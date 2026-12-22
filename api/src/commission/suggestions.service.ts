import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import { loadPolicy, type ActivePolicy, type Prisma, type PrismaClient } from '@crm/db';
import { addMonths, monthStart, suggestMultipliers, type IsoMonth } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { addDays, businessToday, toDate } from '../common/format.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { multiplierKey, requireOpen } from './commission.service.js';
import { flagMonth, installCount } from './engine.js';

type Api = (typeof api)['multiplierSuggestions'];
type Req<K extends keyof Api> = RequestOf<Api[K]>;
type Res<K extends keyof Api> = ResponseOf<Api[K]>;
type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Bonus multipliers suggested when the team reaches an install count (spec §7.4). The rules
 * live in Business rules; a suggestion becomes a multiplier only when someone confirms it.
 */
@Injectable()
export class SuggestionsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  apply({ params, body }: Req<'apply'>, actor: Actor): Promise<Res<'apply'>> {
    const changed = () => new ApiError('suggestion_changed');
    return this.prisma
      .$transaction(async (tx) => {
        await requireOpen(tx, params.month);
        const month = toDate(monthStart(params.month));
        // A repeated confirmation, for example after a lost answer, finds its multipliers made
        // and succeeds without making more.
        const made = await tx.agentMultiplier.findMany({
          where: {
            month,
            agentId: { in: body.agentIds },
            sourceId: body.sourceId,
            basisPoints: body.basisPoints,
            deletedAt: null,
          },
          select: { agentId: true },
        });
        const done = new Set(made.map((row) => row.agentId));
        const wanted = [...new Set(body.agentIds)].filter((agentId) => !done.has(agentId));
        if (wanted.length === 0) return { created: 0 };
        const { policy, items } = await this.read(tx, params.month);
        const offer = items.find(
          (item) =>
            item.fromInstalls === body.fromInstalls &&
            item.basisPoints === body.basisPoints &&
            (item.source?.id ?? null) === body.sourceId,
        );
        const offered = new Set(offer?.agents.map((agent) => agent.id));
        if (!offer || wanted.some((agentId) => !offered.has(agentId))) throw changed();
        const note = `Suggested at ${body.fromInstalls} team installs`;
        for (const agentId of wanted) {
          const row = await tx.agentMultiplier.create({
            data: {
              agentId,
              month,
              sourceId: body.sourceId,
              basisPoints: body.basisPoints,
              note,
              liveKey: multiplierKey(agentId, params.month, body.sourceId),
              createdById: actor.userId,
            },
            select: { id: true },
          });
          await audit(tx, actor, 'commission.multiplier_created', 'agent_multiplier', row.id, {
            agentId,
            month: params.month,
            sourceId: body.sourceId,
            basisPoints: body.basisPoints,
            suggestedAt: body.fromInstalls,
            policyVersion: policy.version,
          });
        }
        await flagMonth(tx, params.month, actor);
        return { created: wanted.length };
      })
      .catch((error: unknown) => {
        // Someone added a multiplier for one of these agents between the read and the write.
        if (isUniqueViolation(error)) throw changed();
        throw error;
      });
  }

  async list({ params }: Req<'list'>): Promise<Res<'list'>> {
    const { installCount, items, unknownSources } = await this.read(this.prisma, params.month);
    return { installCount, items, unknownSources };
  }

  /**
   * The policy in force on the month's last day, or today for the current month: the one the
   * engine prices the month with (see `CommissionEngine.policyOf`).
   */
  private async monthPolicy(db: Db, value: IsoMonth): Promise<ActivePolicy> {
    const today = businessToday(this.config.businessTimeZone);
    const lastDay = addDays(monthStart(addMonths(value, 1)), -1);
    return loadPolicy(db, lastDay < today ? lastDay : today);
  }

  private async read(db: Db, value: IsoMonth): Promise<Res<'list'> & { policy: ActivePolicy }> {
    const policy = await this.monthPolicy(db, value);
    const { tierCountUnit, multiplierSuggestions: rules } = policy.config.commission;
    const count = await installCount(db, value, tierCountUnit);
    const period = await db.commissionPeriod.findUnique({
      where: { month: toDate(monthStart(value)) },
      select: { status: true },
    });
    const codes = [...new Set(rules.flatMap((rule) => (rule.sourceCode ? [rule.sourceCode] : [])))];
    const [sources, agents, existing] = await Promise.all([
      db.leadSource.findMany({
        where: { code: { in: codes }, active: true, deletedAt: null },
        select: { id: true, code: true, name: true },
      }),
      db.agent.findMany({
        where: { active: true, earnsPayout: true, deletedAt: null },
        select: { id: true, displayName: true },
        orderBy: { code: 'asc' },
      }),
      db.agentMultiplier.findMany({
        where: { month: toDate(monthStart(value)), deletedAt: null },
        select: { agentId: true, basisPoints: true, source: { select: { code: true } } },
      }),
    ]);
    const byCode = new Map(sources.map((source) => [source.code, source]));
    const unknownSources = codes.filter((code) => !byCode.has(code));
    if (period?.status === 'closed') {
      return { policy, installCount: count, items: [], unknownSources };
    }
    const names = new Map(agents.map((agent) => [agent.id, agent.displayName]));
    const suggestions = suggestMultipliers({
      installCount: count,
      rules: rules.filter((rule) => rule.sourceCode === null || byCode.has(rule.sourceCode)),
      agentIds: agents.map((agent) => agent.id),
      existing: existing.map((item) => ({
        agentId: item.agentId,
        sourceCode: item.source?.code ?? null,
        basisPoints: item.basisPoints,
      })),
    });
    return {
      policy,
      installCount: count,
      unknownSources,
      items: suggestions.map(({ rule, agentIds }) => {
        const source = rule.sourceCode ? byCode.get(rule.sourceCode) : undefined;
        return {
          fromInstalls: rule.fromInstalls,
          basisPoints: rule.basisPoints,
          source: source ? { id: source.id, name: source.name } : null,
          agents: agentIds.map((id) => ({ id, name: names.get(id) ?? '' })),
        };
      }),
    };
  }
}
