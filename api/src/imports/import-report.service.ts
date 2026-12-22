import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Import, Prisma, PrismaClient } from '@crm/db';
import { compareCounts, placeholderAgentCode, type MonthStatusCount } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { can, type Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { toIsoDate } from '../common/format.js';
import { PRISMA } from '../common/tokens.js';
import {
  reportSchema,
  rowResultSchema,
  statsSchema,
  viewImport,
  type ImportView,
} from './import-view.js';

type ReportView = ResponseOf<typeof api.imports.report>;
type PlaceholderRequest = RequestOf<typeof api.imports.createPlaceholderAgents>;

/** Orders looked up per query for rows saved before the result recorded their state. */
const LOOKUP_CHUNK = 1000;
const CHECKED: readonly Import['status'][] = ['previewed', 'committing', 'committed'];

const tally = (into: Map<string, MonthStatusCount>, month: string, status: string) => {
  const key = `${month}|${status}`;
  const entry = into.get(key) ?? { month, status, rows: 0 };
  entry.rows += 1;
  into.set(key, entry);
};

/** The dry-run report of an import, its count check, and placeholder agents for unknown names. */
@Injectable()
export class ImportReportService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async report(id: string): Promise<ReportView> {
    const item = await this.find(this.prisma, id);
    const stats = statsSchema.parse(item.stats ?? {});
    const report = CHECKED.includes(item.status) && stats.report ? stats.report : null;
    const committed = item.status === 'committed';
    const saved = committed ? await this.savedCounts(item.id) : null;
    const pair = (source: MonthStatusCount[], imported: MonthStatusCount[] | undefined) =>
      imported
        ? compareCounts(source, imported)
        : source.map(({ month, status, rows }) => ({
            month,
            status,
            source: rows,
            imported: null,
            matches: null,
          }));
    const statuses = pair(report?.months ?? [], saved?.statuses);
    const payouts = pair(report?.payouts ?? [], saved?.payouts);
    return {
      checked: report !== null,
      committed,
      rowCount: item.rowCount,
      errors: report ? stats.errors : 0,
      duplicateRows: report?.duplicateRows ?? 0,
      existingMatches: report ? stats.update + stats.unchanged : 0,
      statuses,
      payouts,
      matches: saved ? [...statuses, ...payouts].every((row) => row.matches) : null,
      unresolved: (report?.unresolved ?? []).map((entry) => ({
        ...entry,
        placeholderCode: entry.field === 'agent' ? placeholderAgentCode(entry.value) : null,
      })),
    };
  }

  async createPlaceholderAgents(
    { params, body }: PlaceholderRequest,
    actor: Actor,
  ): Promise<ImportView> {
    // The route needs reference.manage; changing an import also needs the import permission.
    if (!can(actor, 'imports.upload')) throw new ApiError('forbidden');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const item = await this.find(tx, params.id);
        if (item.checkpointRow > 0 || item.status !== 'previewed') {
          throw new ApiError('import_not_ready');
        }
        const report = reportSchema.optional().parse(statsSchema.parse(item.stats ?? {}).report);
        const unknown = new Map(
          (report?.unresolved ?? [])
            .filter((entry) => entry.field === 'agent')
            .map((entry) => [entry.value.toUpperCase(), entry.value]),
        );
        const chosen = [...new Set(body.names.map((name) => name.toUpperCase()))].map((upper) => {
          const value = unknown.get(upper);
          const code = value && placeholderAgentCode(value);
          if (!value || !code) {
            throw new ApiError(
              'invalid_reference',
              `"${upper}" is not an unresolved agent of this import.`,
            );
          }
          return { value, upper, code };
        });
        const codes = chosen.map(({ code }) => code);
        const repeated = codes.filter((code, index) => codes.indexOf(code) !== index);
        if (repeated.length > 0) {
          throw invalid(
            'names',
            `These names would share the code ${[...new Set(repeated)].join(', ')}. Add one, then add the others as its aliases on the Team page.`,
          );
        }
        await this.refuseKnown(tx, chosen);
        for (const { value, upper, code } of chosen) {
          // A placeholder stands for a person nobody has confirmed, so it earns no agent payout.
          const agent = await tx.agent.create({
            data: {
              code,
              displayName: value,
              active: false,
              earnsPayout: false,
              createdById: actor.userId,
            },
            select: { id: true },
          });
          if (upper !== code) {
            await tx.agentAlias.create({
              data: {
                agentId: agent.id,
                system: 'folder',
                alias: value.toLowerCase(),
                createdById: actor.userId,
              },
            });
          }
          await audit(tx, actor, 'agent.placeholder_created', 'agent', agent.id, {
            code,
            importId: item.id,
          });
        }
        const { count } = await tx.import.updateMany({
          where: { id: item.id, version: item.version, status: 'previewed', checkpointRow: 0 },
          data: { status: 'uploaded', lockedUntil: null, version: { increment: 1 } },
        });
        if (count === 0) throw new ApiError('import_not_ready');
        return viewImport(await this.find(tx, item.id));
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ApiError(
          'already_exists',
          'An agent or alias with that code exists. Add the name as its alias on the Team page.',
        );
      }
      throw error;
    }
  }

  /** Refuses names that an agent or alias registered since the check already covers. */
  private async refuseKnown(
    tx: Prisma.TransactionClient,
    chosen: readonly { value: string; code: string }[],
  ): Promise<void> {
    const values = chosen.map(({ value }) => value.toLowerCase());
    const [agents, aliases] = await Promise.all([
      tx.agent.findMany({
        where: { code: { in: chosen.flatMap(({ value, code }) => [code, value.toUpperCase()]) } },
        select: { code: true },
      }),
      tx.agentAlias.findMany({
        where: { system: 'folder', alias: { in: values }, deletedAt: null },
        select: { alias: true },
      }),
    ]);
    const taken = [...agents.map(({ code }) => code), ...aliases.map(({ alias }) => alias)];
    if (taken.length > 0) {
      throw new ApiError(
        'already_exists',
        `Already registered: ${taken.join(', ')}. Add the name as an alias on the Team page, or check the rows again.`,
      );
    }
  }

  /**
   * Saved rows per sale month and status, as the import left each order. Rows saved before the
   * result recorded that are counted from their order as it is now.
   */
  private async savedCounts(
    importId: string,
  ): Promise<{ statuses: MonthStatusCount[]; payouts: MonthStatusCount[] }> {
    const rows = await this.prisma.importRow.findMany({
      where: { importId, status: 'committed' },
      select: { result: true },
    });
    const statuses = new Map<string, MonthStatusCount>();
    const payouts = new Map<string, MonthStatusCount>();
    const lookUp: string[] = [];
    for (const row of rows) {
      const result = rowResultSchema.safeParse(row.result).data;
      if (result?.saved) {
        tally(statuses, result.saved.month, result.saved.service);
        tally(payouts, result.saved.month, result.saved.commission);
      } else if (result?.orderId) {
        lookUp.push(result.orderId);
      }
    }
    for (let start = 0; start < lookUp.length; start += LOOKUP_CHUNK) {
      const ids = lookUp.slice(start, start + LOOKUP_CHUNK);
      const orders = await this.prisma.order.findMany({
        where: { id: { in: [...new Set(ids)] } },
        select: { id: true, saleDate: true, serviceStatus: true, commissionStatus: true },
      });
      const byId = new Map(orders.map((order) => [order.id, order]));
      // One count per file row, so two rows saved onto one order still count twice.
      for (const orderId of ids) {
        const order = byId.get(orderId);
        if (!order) continue;
        const month = toIsoDate(order.saleDate).slice(0, 7);
        tally(statuses, month, order.serviceStatus);
        tally(payouts, month, order.commissionStatus);
      }
    }
    return { statuses: [...statuses.values()], payouts: [...payouts.values()] };
  }

  private async find(tx: Prisma.TransactionClient, id: string): Promise<Import> {
    const item = await tx.import.findFirst({ where: { id, deletedAt: null } });
    if (!item) throw new ApiError('not_found');
    return item;
  }
}
