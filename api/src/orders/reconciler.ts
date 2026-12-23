import type { Prisma, PrismaClient } from '@crm/db';
import { reconcile, type Finding, type IsoDate, type OrderSnapshot } from '@crm/domain';
import type { ActivePolicy } from '@crm/db';
import { Inject, Injectable } from '@nestjs/common';
import { SYSTEM_ACTOR } from '../common/actor.js';
import { toIsoDate } from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { PRISMA } from '../common/tokens.js';
import { setCommission } from './status-writer.js';

const BATCH = 200;
/** Rules this service opens and closes by itself. Others are settled only by a person. */
const RULES = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R8'];

const select = {
  id: true,
  version: true,
  agentId: true,
  saleDate: true,
  installDate: true,
  serviceStatus: true,
  commissionStatus: true,
  attributionRule: true,
  portalLogin: true,
  exceptions: {
    where: { ruleCode: { in: RULES }, deletedAt: null },
    select: { id: true, ruleCode: true, status: true },
  },
} satisfies Prisma.OrderSelect;
type CheckedOrder = Prisma.OrderGetPayload<{ select: typeof select }>;

@Injectable()
export class Reconciler {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  /** Checks one order after a change, in the same transaction. */
  async checkOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    policy: ActivePolicy,
    today: IsoDate,
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select });
    const findings = this.find(order, await this.loadAliases(tx), policy, today);
    await this.apply(tx, order, findings, policy);
  }

  /** Checks many orders after a change, in the same transaction, reading the aliases once. */
  async checkOrders(
    tx: Prisma.TransactionClient,
    orderIds: readonly string[],
    policy: ActivePolicy,
    today: IsoDate,
  ): Promise<void> {
    if (orderIds.length === 0) return;
    const aliases = await this.loadAliases(tx);
    const orders = await tx.order.findMany({ where: { id: { in: [...orderIds] } }, select });
    for (const order of orders) {
      await this.apply(tx, order, this.find(order, aliases, policy, today), policy);
    }
  }

  /** Nightly check of every order. Safe to repeat: it never opens the same problem twice. */
  async checkAll(): Promise<{ checked: number; changed: number }> {
    const { today, policy } = await this.policies.current(this.prisma);
    const aliases = await this.loadAliases(this.prisma);
    let checked = 0;
    let changed = 0;
    let cursor: string | undefined;
    for (;;) {
      const orders = await this.prisma.order.findMany({
        where: { deletedAt: null, ...(cursor && { id: { gt: cursor } }) },
        orderBy: { id: 'asc' },
        take: BATCH,
        select,
      });
      for (const order of orders) {
        if (!this.needsWork(order, this.find(order, aliases, policy, today))) continue;
        // Read again inside the transaction, because a user may have changed the order meanwhile.
        await this.prisma.$transaction((tx) => this.checkOrder(tx, order.id, policy, today));
        changed += 1;
      }
      checked += orders.length;
      cursor = orders.at(-1)?.id;
      if (orders.length < BATCH) return { checked, changed };
    }
  }

  private async loadAliases(tx: Prisma.TransactionClient): Promise<Map<string, string>> {
    const aliases = await tx.agentAlias.findMany({
      where: { system: 'oasys', deletedAt: null },
      select: { alias: true, agentId: true },
    });
    return new Map(aliases.map(({ alias, agentId }) => [alias, agentId]));
  }

  private find(
    order: CheckedOrder,
    aliases: ReadonlyMap<string, string>,
    policy: ActivePolicy,
    today: IsoDate,
  ): Finding[] {
    const snapshot: OrderSnapshot = {
      service: order.serviceStatus,
      commission: order.commissionStatus,
      saleDate: toIsoDate(order.saleDate),
      installDate: order.installDate && toIsoDate(order.installDate),
      attribution: {
        agentId: order.agentId,
        rule: order.attributionRule,
        portalLogin: order.portalLogin
          ? {
              alias: order.portalLogin,
              agentId: aliases.get(order.portalLogin.toLowerCase()) ?? null,
            }
          : null,
      },
    };
    return reconcile(snapshot, policy.config, today);
  }

  private plan(order: CheckedOrder, findings: readonly Finding[]) {
    const isOpen = (status: string) => status === 'open' || status === 'in_progress';
    const found = new Set<string>(findings.map((finding) => finding.rule));
    // R4 stays open once it has moved the commission, until the money is settled.
    const keepOpen = (rule: string) =>
      found.has(rule) ||
      (rule === 'R4' && ['missing', 'disputed'].includes(order.commissionStatus));
    return {
      open: findings.filter(
        ({ rule }) =>
          !order.exceptions.some(
            (e) => e.ruleCode === rule && (isOpen(e.status) || e.status === 'ignored'),
          ),
      ),
      close: order.exceptions.filter((e) => isOpen(e.status) && !keepOpen(e.ruleCode)),
      move: findings.find((finding) => finding.moveCommissionTo)?.moveCommissionTo,
    };
  }

  private needsWork(order: CheckedOrder, findings: readonly Finding[]): boolean {
    const { open, close, move } = this.plan(order, findings);
    return open.length > 0 || close.length > 0 || move !== undefined;
  }

  private async apply(
    tx: Prisma.TransactionClient,
    order: CheckedOrder,
    findings: readonly Finding[],
    policy: ActivePolicy,
  ): Promise<void> {
    const { open, close, move } = this.plan(order, findings);
    if (open.length > 0) {
      await tx.orderException.createMany({
        data: open.map(({ rule, severity }) => ({
          orderId: order.id,
          ruleCode: rule,
          severity,
          createdById: SYSTEM_ACTOR.userId,
        })),
        skipDuplicates: true,
      });
    }
    if (close.length > 0) {
      await tx.orderException.updateMany({
        where: { id: { in: close.map((exception) => exception.id) } },
        data: {
          status: 'resolved',
          resolution: 'The order no longer has this problem.',
          version: { increment: 1 },
        },
      });
    }
    if (move) {
      await setCommission(tx, order, move, {
        actorId: SYSTEM_ACTOR.userId,
        policyVersion: policy.version,
        origin: 'system',
        occurredAt: new Date(),
        reason: `No payment within ${policy.config.missingAfterDays} days of the install`,
      });
    }
  }
}
