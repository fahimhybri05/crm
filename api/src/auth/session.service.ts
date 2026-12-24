import type { api, ResponseOf } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import type { OrderScope } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { PRISMA } from '../common/tokens.js';
import { accessInclude, accessOf } from '../common/user-access.js';
import { randomToken, sha256 } from './crypto.js';

export const SESSION_COOKIE = 'crm_session';
export const SESSION_SECONDS = 8 * 60 * 60;
const IDLE_MS = 60 * 60 * 1000;
const TOUCH_MS = 60 * 1000;

export type NextStep = 'two_factor' | 'change_password' | 'set_up_two_factor';

export interface SignedInSession {
  id: string;
  user: { id: string; email: string; displayName: string };
  roles: string[];
  /** After the user's own settings are applied. */
  permissions: string[];
  agentId: string | null;
  scope: OrderScope;
  next: NextStep | null;
  twoFactorEnabled: boolean;
  /** A role of the user requires two-factor sign-in, so the user cannot turn it off. */
  twoFactorRequired: boolean;
}

export type SessionView = ResponseOf<typeof api.auth.me>;

@Injectable()
export class SessionService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async create(userId: string, ip: string, userAgent: string | undefined): Promise<string> {
    const token = randomToken();
    await this.prisma.session.create({
      data: {
        id: sha256(token),
        userId,
        ip,
        userAgent: userAgent?.slice(0, 400) ?? null,
        expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000),
      },
    });
    return token;
  }

  async find(token: string): Promise<SignedInSession | null> {
    const now = Date.now();
    const session = await this.prisma.session.findUnique({
      where: { id: sha256(token) },
      include: {
        user: { include: accessInclude },
      },
    });
    if (!session) return null;
    const { user } = session;
    const live =
      session.expiresAt.getTime() > now &&
      session.lastSeenAt.getTime() > now - IDLE_MS &&
      user.active &&
      !user.deletedAt;
    if (!live) return null;
    if (session.lastSeenAt.getTime() < now - TOUCH_MS) {
      await this.prisma.session.updateMany({
        where: { id: session.id },
        data: { lastSeenAt: new Date(now) },
      });
    }
    const roles = user.roles.map(({ role }) => role).filter((role) => !role.deletedAt);
    const twoFactorEnabled = user.totpEnabledAt !== null;
    const twoFactorRequired = roles.some((role) => role.requiresTwoFactor);
    const next: NextStep | null =
      twoFactorEnabled && !session.twoFactorPassed
        ? 'two_factor'
        : user.mustChangePassword
          ? 'change_password'
          : !twoFactorEnabled && twoFactorRequired
            ? 'set_up_two_factor'
            : null;
    const access = accessOf(user);
    return {
      id: session.id,
      user: { id: user.id, email: user.email, displayName: user.displayName },
      roles: roles.map((role) => role.code),
      permissions: access.permissions,
      agentId: user.agentId,
      scope: access.scope,
      next,
      twoFactorEnabled,
      twoFactorRequired,
    };
  }

  /** Marks two-factor as passed and replaces the cookie value, so an older copy stops working. */
  async upgrade(sessionId: string): Promise<string> {
    const token = randomToken();
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { id: sha256(token), twoFactorPassed: true },
    });
    return token;
  }

  async end(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  async deleteExpired(): Promise<void> {
    await this.prisma.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: new Date() } },
          { lastSeenAt: { lt: new Date(Date.now() - IDLE_MS) } },
        ],
      },
    });
  }
}

export const viewSession = ({ scope, ...session }: SignedInSession): SessionView => ({
  ...session,
  permissions: session.permissions as SessionView['permissions'],
  orderScope: scope.kind,
});
