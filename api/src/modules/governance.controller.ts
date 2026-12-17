import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { PolicyVersion, PrismaClient } from '@crm/db';
import { businessPolicySchema } from '@crm/domain';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { invalid } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { addDays, toDate, toIsoDate } from '../common/format.js';
import { afterId, toPage } from '../common/paging.js';
import { PolicyService } from '../common/policy.service.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';

const { policies, audit: auditApi } = api;
type PolicyView = ResponseOf<typeof policies.create>;

const viewPolicy = (row: PolicyVersion, names: ReadonlyMap<string, string>): PolicyView => ({
  version: row.version,
  effectiveFrom: toIsoDate(row.effectiveFrom),
  config: businessPolicySchema.parse(row.config),
  reason: row.reason,
  createdAt: row.createdAt.toISOString(),
  createdBy: names.get(row.createdById) ?? '',
});

@Controller()
export class GovernanceController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly service: PolicyService,
  ) {}

  @Route(policies.list)
  async listPolicies(): Promise<ResponseOf<typeof policies.list>> {
    const rows = await this.prisma.policyVersion.findMany({ orderBy: { version: 'desc' } });
    const names = await this.userNames(rows.map((row) => row.createdById));
    const { policy } = await this.service.current(this.prisma);
    return { currentVersion: policy.version, items: rows.map((row) => viewPolicy(row, names)) };
  }

  @Route(policies.create)
  createPolicy(
    @Input() { body }: RequestOf<typeof policies.create>,
    @CurrentActor() actor: Actor,
  ): Promise<PolicyView> {
    return this.prisma.$transaction(async (tx) => {
      const { today } = await this.service.current(tx);
      if (body.effectiveFrom < today) {
        throw invalid('effectiveFrom', 'The start date cannot be in the past');
      }
      const latest = await tx.policyVersion.aggregate({ _max: { version: true } });
      const row = await tx.policyVersion.create({
        data: {
          version: (latest._max.version ?? 0) + 1,
          effectiveFrom: toDate(body.effectiveFrom),
          config: body.config,
          reason: body.reason,
          createdById: actor.userId,
        },
      });
      await audit(tx, actor, 'policy.created', 'policy', String(row.version), {
        effectiveFrom: body.effectiveFrom,
        reason: body.reason,
      });
      return viewPolicy(row, await this.userNames([actor.userId]));
    });
  }

  @Route(auditApi.list)
  async listAudit(
    @Input() { query }: RequestOf<typeof auditApi.list>,
  ): Promise<ResponseOf<typeof auditApi.list>> {
    const { cursor, limit, from, to, ...filters } = query;
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...filters,
        ...afterId(cursor),
        at: { gte: from && toDate(from), lt: to && toDate(addDays(to, 1)) },
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    const names = await this.userNames(rows.map((row) => row.actorId));
    return toPage(rows, limit, (row) => ({
      ...row,
      at: row.at.toISOString(),
      actor: names.get(row.actorId) ?? '',
    }));
  }

  private async userNames(ids: string[]): Promise<Map<string, string>> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((user) => [user.id, user.displayName]));
  }
}
