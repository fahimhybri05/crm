import type { PrismaClient } from '@crm/db';
import { rowResultSchema } from './import-view.js';

const BATCH = 500;

/**
 * Fills import_rows.order_id on rows committed before 0.23.0, from the order id their result
 * already records, so a retention purge finds every row that holds a customer's data (ADR 0013).
 * Walks the rows once per process by id, so a row whose result names no order is read only once.
 * Returns the number of rows read; 0 means it is done.
 */
export class ImportRowOrderBackfill {
  private after: string | null = null;
  private done = false;

  constructor(private readonly prisma: PrismaClient) {}

  async step(): Promise<number> {
    if (this.done) return 0;
    const rows = await this.prisma.importRow.findMany({
      where: {
        status: 'committed',
        orderId: null,
        ...(this.after === null ? {} : { id: { gt: this.after } }),
      },
      select: { id: true, result: true, updatedAt: true },
      orderBy: { id: 'asc' },
      take: BATCH,
    });
    const wanted = rows.flatMap((row) => {
      const orderId = rowResultSchema.safeParse(row.result).data?.orderId;
      return orderId ? [{ row, orderId }] : [];
    });
    const found = await this.prisma.order.findMany({
      where: { id: { in: [...new Set(wanted.map((item) => item.orderId))] } },
      select: { id: true },
    });
    const exists = new Set(found.map((order) => order.id));
    for (const { row, orderId } of wanted) {
      if (!exists.has(orderId)) continue;
      await this.prisma.importRow.updateMany({
        where: { id: row.id, orderId: null },
        data: { orderId, updatedAt: row.updatedAt },
      });
    }
    const last = rows.at(-1);
    if (last) this.after = last.id;
    if (rows.length < BATCH) this.done = true;
    return rows.length;
  }
}
