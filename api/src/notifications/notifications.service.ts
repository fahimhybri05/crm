import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import { SYSTEM_USER_ID, type Prisma, type PrismaClient } from '@crm/db';
import {
  notificationKindsFor,
  receives,
  type EmailDefaults,
  type NotificationKind,
  type ResolvedAccess,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { invalid, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { PolicyService } from '../common/policy.service.js';
import { CONFIG, MAILER, PRISMA } from '../common/tokens.js';
import { accessInclude, accessOf } from '../common/user-access.js';
import type { Config } from '../config.js';
import type { Mailer } from '../outbox/mailer.js';

type Db = PrismaClient | Prisma.TransactionClient;
type Preferences = ResponseOf<typeof api.notifications.get>;

const recipientInclude = {
  ...accessInclude,
  notificationPreferences: { where: { deletedAt: null }, select: { kind: true, email: true } },
} satisfies Prisma.UserInclude;
type RecipientRow = Prisma.UserGetPayload<{ include: typeof recipientInclude }>;

export interface Recipient {
  id: string;
  email: string;
  agentId: string | null;
  access: ResolvedAccess;
}

const choicesOf = (row: RecipientRow): Map<NotificationKind, boolean> =>
  new Map(row.notificationPreferences.map((choice) => [choice.kind, choice.email]));

const asNotificationAccess = (row: RecipientRow, access: ResolvedAccess) => ({
  permissions: access.permissions,
  scope: access.scope,
  agentId: row.agentId,
});

/** Who receives which email, and each user's own choices. */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(MAILER) private readonly mailer: Mailer | null,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  async preferences(actor: Actor): Promise<Preferences> {
    return this.view(this.prisma, actor.userId, await this.defaults(this.prisma));
  }

  async save(
    actor: Actor,
    request: RequestOf<typeof api.notifications.save>,
  ): Promise<Preferences> {
    try {
      return await this.saveOnce(actor, request);
    } catch (error) {
      // Two first saves of one kind at once: the second finds the row the first made.
      if (!isUniqueViolation(error)) throw error;
      return this.saveOnce(actor, request);
    }
  }

  private saveOnce(
    actor: Actor,
    { body }: RequestOf<typeof api.notifications.save>,
  ): Promise<Preferences> {
    return this.prisma.$transaction(async (tx) => {
      const defaults = await this.defaults(tx);
      const row = await tx.user.findUniqueOrThrow({
        where: { id: actor.userId },
        include: recipientInclude,
      });
      const offered = notificationKindsFor(asNotificationAccess(row, accessOf(row)));
      const before = choicesOf(row);
      const changed: Record<string, { from: boolean; to: boolean }> = {};
      for (const [index, item] of body.items.entries()) {
        if (!offered.includes(item.kind)) {
          throw invalid(`items.${index}.kind`, 'This email cannot reach you');
        }
        const from = before.get(item.kind) ?? defaults[item.kind];
        // A choice equal to the default is stored too, so a later change of the default
        // does not undo what the user chose.
        if (before.get(item.kind) === item.email) continue;
        await tx.notificationPreference.upsert({
          where: { userId_kind: { userId: actor.userId, kind: item.kind } },
          create: {
            userId: actor.userId,
            kind: item.kind,
            email: item.email,
            createdById: actor.userId,
          },
          update: { email: item.email, deletedAt: null, version: { increment: 1 } },
        });
        if (from !== item.email) changed[item.kind] = { from, to: item.email };
      }
      if (Object.keys(changed).length > 0) {
        await audit(tx, actor, 'notifications.changed', 'user', actor.userId, changed);
      }
      return this.view(tx, actor.userId, defaults);
    });
  }

  /**
   * The users who receive a kind of email, among the ones given: active, able to receive it from
   * what they may see, and not switched off. Without ids: every user who receives it.
   */
  async recipients(
    db: Db,
    kind: NotificationKind,
    userIds?: readonly string[],
  ): Promise<Recipient[]> {
    if (userIds?.length === 0) return [];
    const defaults = await this.defaults(db);
    const rows = await db.user.findMany({
      where: {
        active: true,
        deletedAt: null,
        id: userIds ? { in: [...userIds], not: SYSTEM_USER_ID } : { not: SYSTEM_USER_ID },
      },
      include: recipientInclude,
      orderBy: { id: 'asc' },
    });
    return rows.flatMap((row) => {
      const access = accessOf(row);
      return receives(asNotificationAccess(row, access), kind, choicesOf(row), defaults)
        ? [{ id: row.id, email: row.email, agentId: row.agentId, access }]
        : [];
    });
  }

  private async view(db: Db, userId: string, defaults: EmailDefaults): Promise<Preferences> {
    const row = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: recipientInclude,
    });
    const choices = choicesOf(row);
    return {
      emailConfigured: this.mailer !== null,
      items: notificationKindsFor(asNotificationAccess(row, accessOf(row))).map((kind) => ({
        kind,
        email: choices.get(kind) ?? defaults[kind],
      })),
    };
  }

  /** Whether each email is on for users who have not chosen, from Business rules. */
  private async defaults(db: Db): Promise<EmailDefaults> {
    const { policy } = await this.policies.current(db);
    return policy.config.notifications.emailDefaults;
  }

  /** The admin app's address, for links in emails. */
  link(path: string): string {
    return `${this.config.adminOrigins[0]}${path}`;
  }
}
