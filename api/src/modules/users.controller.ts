import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { SYSTEM_USER_ID } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import { revokeTokensOf } from '../api-tokens/api-tokens.service.js';
import { hashPassword } from '../auth/auth.service.js';
import { randomCode } from '../auth/crypto.js';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { afterId, toPage } from '../common/paging.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';
import { accessInclude, accessOf, takesOrders } from '../common/user-access.js';

const { users } = api;
type UserView = ResponseOf<typeof users.update>;

type AccessInput = NonNullable<RequestOf<typeof users.update>['body']['access']>;

const include = {
  roles: { include: { role: true } },
  agent: { select: { id: true, code: true, displayName: true } },
  access: { where: { deletedAt: null } },
} satisfies Prisma.UserInclude;
const view = (user: Prisma.UserGetPayload<{ include: typeof include }>): UserView => ({
  id: user.id,
  version: user.version,
  email: user.email,
  displayName: user.displayName,
  active: user.active,
  roles: user.roles.map(({ role }) => role.code).sort(),
  agent: user.agent && { id: user.agent.id, code: user.agent.code, name: user.agent.displayName },
  access: {
    orderScope: user.access?.orderScope ?? null,
    canViewCommission: user.access?.canViewCommission ?? null,
    canChangeStatus: user.access?.canChangeStatus ?? null,
    canExport: user.access?.canExport ?? null,
    canViewLeads: user.access?.canViewLeads ?? null,
  },
  twoFactorEnabled: user.totpEnabledAt !== null,
  createdAt: user.createdAt.toISOString(),
});

/** Checks that the agent exists and has no other login. */
async function linkableAgent(
  tx: Prisma.TransactionClient,
  agentId: string,
  userId: string | null,
): Promise<void> {
  const agent = await tx.agent.findFirst({ where: { id: agentId, deletedAt: null } });
  if (!agent) throw new ApiError('invalid_reference', 'The agent does not exist.');
  const other = await tx.user.findFirst({
    where: { agentId, ...(userId && { NOT: { id: userId } }) },
    select: { id: true },
  });
  if (other) throw new ApiError('already_exists', 'That agent already has a login.');
}

async function saveAccess(
  tx: Prisma.TransactionClient,
  userId: string,
  access: AccessInput,
  actor: Actor,
): Promise<void> {
  await tx.userAccess.upsert({
    where: { userId },
    create: { ...access, userId, createdById: actor.userId },
    update: { ...access, deletedAt: null, version: { increment: 1 } },
  });
}

const hasKeys = (value: object | undefined): value is object =>
  value !== undefined && Object.keys(value).length > 0;

/** On create, a null setting is the same as no setting. */
const setValues = (access: AccessInput | undefined): AccessInput =>
  Object.fromEntries(Object.entries(access ?? {}).filter(([, value]) => value !== null));

type RoleRow = Prisma.RoleGetPayload<{ include: { permissions: true } }>;

function toRoleView(role: RoleRow): ResponseOf<typeof users.setRoleTwoFactor> {
  return {
    code: role.code,
    name: role.name,
    requiresTwoFactor: role.requiresTwoFactor,
    orderScope: role.orderScope,
    showsCommission: role.showsCommission,
    permissions: role.permissions.map((entry) => entry.permission).sort(),
  };
}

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
      if (body.agentId) await linkableAgent(tx, body.agentId, null);
      const { id } = await tx.user.create({
        data: {
          email: body.email.toLowerCase(),
          displayName: body.displayName,
          passwordHash,
          mustChangePassword: true,
          agentId: body.agentId ?? null,
          createdById: actor.userId,
          roles: { create: roleIds.map((roleId) => ({ roleId })) },
        },
        select: { id: true },
      });
      const access = setValues(body.access);
      if (hasKeys(access)) await saveAccess(tx, id, access, actor);
      await audit(tx, actor, 'user.created', 'user', id, {
        roles: body.roles,
        ...(body.agentId && { agentId: body.agentId }),
        ...(hasKeys(access) && { access }),
      });
      return {
        user: view(await tx.user.findUniqueOrThrow({ where: { id }, include })),
        temporaryPassword,
      };
    });
  }

  @Route(users.update)
  update(
    @Input() { params, body, version }: RequestOf<typeof users.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<UserView> {
    const { id } = params;
    const changesAccess = Boolean(body.roles) || body.agentId !== undefined || hasKeys(body.access);
    if (id === actor.userId && (body.active === false || changesAccess)) {
      throw new ApiError(
        'forbidden',
        'You cannot change your own roles, agent or access, or deactivate yourself.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await this.requireUser(tx, id);
      if (body.agentId) await linkableAgent(tx, body.agentId, id);
      const { count } = await tx.user.updateMany({
        where: { id, version },
        data: {
          displayName: body.displayName,
          active: body.active,
          agentId: body.agentId,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      if (body.roles) {
        const roleIds = await findRoles(tx, body.roles);
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: id, roleId })) });
      }
      if (hasKeys(body.access)) await saveAccess(tx, id, body.access, actor);
      // Access is read when a session is checked, so ending them makes the change take effect.
      if (changesAccess || body.active === false) {
        await tx.session.deleteMany({ where: { userId: id } });
      }
      if (body.active === false) await revokeTokensOf(tx, id, actor, 'deactivated');
      await audit(tx, actor, 'user.updated', 'user', id, {
        ...(body.roles && { roles: body.roles }),
        ...(body.active !== undefined && { active: body.active }),
        ...(body.displayName && { displayName: body.displayName }),
        ...(body.agentId !== undefined && { agentId: body.agentId }),
        ...(hasKeys(body.access) && { access: body.access }),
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
      await revokeTokensOf(tx, id, actor, 'access_reset');
      await audit(tx, actor, 'user.access_reset', 'user', id);
    });
    return { temporaryPassword };
  }

  @Route(users.assignable)
  async assignable(): Promise<ResponseOf<typeof users.assignable>> {
    const rows = await this.prisma.user.findMany({
      where: { active: true, deletedAt: null, NOT: { id: SYSTEM_USER_ID } },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      include: accessInclude,
    });
    return {
      items: rows
        .filter((user) => takesOrders(accessOf(user)))
        .map((user) => ({ id: user.id, name: user.displayName })),
    };
  }

  @Route(users.roles)
  async roles(): Promise<ResponseOf<typeof users.roles>> {
    const roles = await this.prisma.role.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      include: { permissions: true },
    });
    return { items: roles.map(toRoleView) };
  }

  @Route(users.setRoleTwoFactor)
  async setRoleTwoFactor(
    @CurrentActor() actor: Actor,
    @Input() { params, body }: RequestOf<typeof users.setRoleTwoFactor>,
  ): Promise<ResponseOf<typeof users.setRoleTwoFactor>> {
    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.findFirst({
        where: { code: params.code, deletedAt: null },
        include: { permissions: true },
      });
      if (!role) throw new ApiError('not_found');
      if (role.requiresTwoFactor === body.required) return toRoleView(role);
      // Setting a value is safe to repeat, so a concurrent change needs no version check.
      await tx.role.updateMany({
        where: { id: role.id },
        data: { requiresTwoFactor: body.required, version: { increment: 1 } },
      });
      await audit(tx, actor, 'role.two_factor_changed', 'role', role.id, {
        role: role.code,
        from: role.requiresTwoFactor,
        to: body.required,
      });
      return toRoleView({ ...role, requiresTwoFactor: body.required });
    });
  }

  private async requireUser(tx: Prisma.TransactionClient, id: string): Promise<void> {
    const user = await tx.user.findFirst({
      where: { id, deletedAt: null, NOT: { id: SYSTEM_USER_ID } },
      select: { id: true },
    });
    if (!user) throw new ApiError('not_found');
  }
}
