import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { SYSTEM_USER_ID } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import { hashPassword } from '../auth/auth.service.js';
import { randomCode } from '../auth/crypto.js';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { afterId, toPage } from '../common/paging.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';

const { users } = api;
type UserView = ResponseOf<typeof users.update>;

const include = { roles: { include: { role: true } } } satisfies Prisma.UserInclude;
const view = (user: Prisma.UserGetPayload<{ include: typeof include }>): UserView => ({
  id: user.id,
  version: user.version,
  email: user.email,
  displayName: user.displayName,
  active: user.active,
  roles: user.roles.map(({ role }) => role.code).sort(),
  twoFactorEnabled: user.totpEnabledAt !== null,
  createdAt: user.createdAt.toISOString(),
});

async function findRoles(tx: Prisma.TransactionClient, codes: string[]): Promise<string[]> {
  const wanted = [...new Set(codes)];
  const roles = await tx.role.findMany({ where: { code: { in: wanted }, deletedAt: null } });
  if (roles.length !== wanted.length) {
    throw new ApiError('invalid_reference', 'A role does not exist.');
  }
  return roles.map((role) => role.id);
}

@Controller()
export class UsersController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Route(users.list)
  async list(
    @Input() { query }: RequestOf<typeof users.list>,
  ): Promise<ResponseOf<typeof users.list>> {
    const rows = await this.prisma.user.findMany({
      where: {
        // Two conditions on id, so they cannot share one object.
        AND: [{ id: { not: SYSTEM_USER_ID } }, afterId(query.cursor)],
        deletedAt: null,
        active: query.active,
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      include,
    });
    return toPage(rows, query.limit, view);
  }

  @Route(users.create)
  async create(
    @Input() { body }: RequestOf<typeof users.create>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof users.create>> {
    const temporaryPassword = randomCode(16);
    const passwordHash = await hashPassword(temporaryPassword);
    return this.prisma.$transaction(async (tx) => {
      const roleIds = await findRoles(tx, body.roles);
      const user = await tx.user.create({
        data: {
          email: body.email.toLowerCase(),
          displayName: body.displayName,
          passwordHash,
          mustChangePassword: true,
          createdById: actor.userId,
          roles: { create: roleIds.map((roleId) => ({ roleId })) },
        },
        include,
      });
      await audit(tx, actor, 'user.created', 'user', user.id, { roles: body.roles });
      return { user: view(user), temporaryPassword };
    });
  }

  @Route(users.update)
  update(
    @Input() { params, body, version }: RequestOf<typeof users.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<UserView> {
    const { id } = params;
    if (id === actor.userId && (body.active === false || body.roles)) {
      throw new ApiError('forbidden', 'You cannot change your own roles or deactivate yourself.');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.requireUser(tx, id);
      const { count } = await tx.user.updateMany({
        where: { id, version },
        data: {
          displayName: body.displayName,
          active: body.active,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      if (body.roles) {
        const roleIds = await findRoles(tx, body.roles);
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: id, roleId })) });
      }
      if (body.roles || body.active === false) {
        await tx.session.deleteMany({ where: { userId: id } });
      }
      await audit(tx, actor, 'user.updated', 'user', id, {
        ...(body.roles && { roles: body.roles }),
        ...(body.active !== undefined && { active: body.active }),
        ...(body.displayName && { displayName: body.displayName }),
      });
      return view(await tx.user.findUniqueOrThrow({ where: { id }, include }));
    });
  }

  @Route(users.resetAccess)
  async resetAccess(
    @Input() { params }: RequestOf<typeof users.resetAccess>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof users.resetAccess>> {
    const { id } = params;
    const temporaryPassword = randomCode(16);
    const passwordHash = await hashPassword(temporaryPassword);
    await this.prisma.$transaction(async (tx) => {
      await this.requireUser(tx, id);
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: true,
          totpSecret: null,
          totpEnabledAt: null,
          totpLastStep: null,
          failedSignIns: 0,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });
      await tx.recoveryCode.deleteMany({ where: { userId: id } });
      await tx.session.deleteMany({ where: { userId: id } });
      await audit(tx, actor, 'user.access_reset', 'user', id);
    });
    return { temporaryPassword };
  }

  @Route(users.roles)
  async roles(): Promise<ResponseOf<typeof users.roles>> {
    const roles = await this.prisma.role.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      include: { permissions: true },
    });
    return {
      items: roles.map((role) => ({
        code: role.code,
        name: role.name,
        requiresTwoFactor: role.requiresTwoFactor,
        permissions: role.permissions.map((entry) => entry.permission).sort(),
      })),
    };
  }

  private async requireUser(tx: Prisma.TransactionClient, id: string): Promise<void> {
    const user = await tx.user.findFirst({
      where: { id, deletedAt: null, NOT: { id: SYSTEM_USER_ID } },
      select: { id: true },
    });
    if (!user) throw new ApiError('not_found');
  }
}
