import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import {
  API_TOKEN_PREFIX,
  API_TOKEN_SCOPES,
  apiTokenPermissions,
  type ApiTokenScope,
  type OrderScope,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { randomToken, sha256 } from '../auth/crypto.js';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { afterId, toPage } from '../common/paging.js';
import { PRISMA } from '../common/tokens.js';
import { accessInclude, accessOf } from '../common/user-access.js';

type Item = ResponseOf<typeof api.apiTokens.list>['items'][number];
type ListQuery = RequestOf<typeof api.apiTokens.list>['query'];
type CreateBody = RequestOf<typeof api.apiTokens.create>['body'];

/** The access a token gives on one request. */
export interface TokenAccess {
  tokenId: string;
  userId: string;
  permissions: string[];
  agentId: string | null;
  scope: OrderScope;
}

const TOUCH_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const person = { select: { id: true, displayName: true } } as const;
const itemInclude = { user: person, revokedBy: person } satisfies Prisma.ApiTokenInclude;
type Row = Prisma.ApiTokenGetPayload<{ include: typeof itemInclude }>;

const SCOPE_SET = new Set<string>(API_TOKEN_SCOPES);
/** Scopes as stored; a name a later release no longer knows is left out rather than trusted. */
const scopesOf = (value: Prisma.JsonValue): ApiTokenScope[] =>
  Array.isArray(value)
    ? value.filter(
        (scope): scope is ApiTokenScope => typeof scope === 'string' && SCOPE_SET.has(scope),
      )
    : [];

const stateOf = (row: Row, now: number): Item['state'] =>
  row.revokedAt ? 'revoked' : row.expiresAt.getTime() <= now ? 'expired' : 'active';

const view = (row: Row, now = Date.now()): Item => ({
  id: row.id,
  version: row.version,
  name: row.name,
  hint: row.hint,
  scopes: scopesOf(row.scopes),
  owner: { id: row.user.id, name: row.user.displayName },
  expiresAt: row.expiresAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  revokedAt: row.revokedAt?.toISOString() ?? null,
  revokedBy: row.revokedBy && { id: row.revokedBy.id, name: row.revokedBy.displayName },
  state: stateOf(row, now),
  createdAt: row.createdAt.toISOString(),
});

/**
 * Revokes every live token of a user, in the caller's transaction. Used when an administrator
 * resets the user's sign-in or deactivates the user: either can mean the account was taken over,
 * and tokens made by an intruder must not come back when the account is restored.
 */
export async function revokeTokensOf(
  tx: Prisma.TransactionClient,
  userId: string,
  actor: Actor,
  reason: 'access_reset' | 'deactivated',
): Promise<void> {
  const live = await tx.apiToken.findMany({
    where: { userId, revokedAt: null, deletedAt: null },
    select: { id: true },
  });
  if (live.length === 0) return;
  await tx.apiToken.updateMany({
    where: { id: { in: live.map((token) => token.id) }, revokedAt: null },
    data: { revokedAt: new Date(), revokedById: actor.userId, version: { increment: 1 } },
  });
  for (const token of live) {
    await audit(tx, actor, 'api_token.revoked', 'api_token', token.id, { owner: userId, reason });
  }
}

@Injectable()
export class ApiTokensService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * The access behind a token, worked out afresh on every request from the owner's current roles
   * and settings. Null when the token is unknown, revoked or expired, or its owner cannot sign in.
   */
  async authenticate(token: string): Promise<TokenAccess | null> {
    if (!token.startsWith(API_TOKEN_PREFIX)) return null;
    const row = await this.prisma.apiToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: { include: accessInclude } },
    });
    const now = Date.now();
    if (!row || row.deletedAt || row.revokedAt || row.expiresAt.getTime() <= now) return null;
    const { user } = row;
    // A password reset by an administrator can mean the account was taken over: tokens stop too.
    if (!user.active || user.deletedAt || user.mustChangePassword) return null;
    if (!row.lastUsedAt || row.lastUsedAt.getTime() < now - TOUCH_MS) {
      await this.prisma.apiToken.updateMany({
        where: { id: row.id },
        data: { lastUsedAt: new Date(now) },
      });
    }
    const access = accessOf(user);
    // Tokens belong to people trusted with them: losing the permission pauses them.
    if (!access.permissions.includes('api_tokens.manage')) return null;
    return {
      tokenId: row.id,
      userId: user.id,
      permissions: apiTokenPermissions(access.permissions, scopesOf(row.scopes)),
      agentId: user.agentId,
      scope: access.scope,
    };
  }

  async list(query: ListQuery, actor: Actor): Promise<ResponseOf<typeof api.apiTokens.list>> {
    if (query.owner === 'all' && !can(actor, 'users.manage')) {
      throw new ApiError(
        'forbidden',
        'Listing everyone\'s tokens needs the permission "users.manage".',
      );
    }
    const now = new Date();
    const and: Prisma.ApiTokenWhereInput[] = [{ deletedAt: null }, afterId(query.cursor)];
    if (query.owner === 'me') and.push({ userId: actor.userId });
    if (query.state === 'revoked') and.push({ revokedAt: { not: null } });
    if (query.state === 'expired') and.push({ revokedAt: null, expiresAt: { lte: now } });
    if (query.state === 'active') and.push({ revokedAt: null, expiresAt: { gt: now } });
    const rows = await this.prisma.apiToken.findMany({
      where: { AND: and },
      include: itemInclude,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, (row) => view(row, now.getTime()));
  }

  async create(body: CreateBody, actor: Actor): Promise<ResponseOf<typeof api.apiTokens.create>> {
    const token = `${API_TOKEN_PREFIX}${randomToken()}`;
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.apiToken.create({
        data: {
          userId: actor.userId,
          name: body.name,
          tokenHash: sha256(token),
          hint: `${API_TOKEN_PREFIX}…${token.slice(-4)}`,
          scopes: body.scopes,
          expiresAt: new Date(Date.now() + body.lifetimeDays * DAY_MS),
          createdById: actor.userId,
        },
        include: itemInclude,
      });
      await audit(tx, actor, 'api_token.created', 'api_token', created.id, {
        name: body.name,
        scopes: body.scopes,
        lifetimeDays: body.lifetimeDays,
      });
      return created;
    });
    return { token, item: view(row) };
  }

  async revoke(id: string, version: number, actor: Actor): Promise<Item> {
    return this.prisma.$transaction(async (tx) => {
      const where: Prisma.ApiTokenWhereInput = { id, deletedAt: null };
      // Someone else's token is not found unless the user may manage users, so ids do not leak.
      if (!can(actor, 'users.manage')) where.userId = actor.userId;
      const before = await tx.apiToken.findFirst({ where, include: itemInclude });
      if (!before) throw new ApiError('not_found');
      // Revoking a revoked token changes nothing, whatever version the caller read.
      if (before.revokedAt) return view(before);
      if (before.version !== version) throw new ApiError('version_conflict');
      const { count } = await tx.apiToken.updateMany({
        where: { id, version, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: actor.userId, version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await audit(tx, actor, 'api_token.revoked', 'api_token', id, {
        owner: before.userId,
      });
      const after = await tx.apiToken.findUniqueOrThrow({ where: { id }, include: itemInclude });
      return view(after);
    });
  }
}
