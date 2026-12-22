import type { api, ResponseOf } from '@crm/contracts';
import type { Import } from '@crm/db';
import { IMPORT_FIELDS, missingColumns, type ColumnMapping, type ImportOptions } from '@crm/domain';
import { z } from 'zod';
import { toIsoDate } from '../common/format.js';

export type ImportView = ResponseOf<typeof api.imports.get>;

export const mappingSchema = z.record(z.string(), z.enum(IMPORT_FIELDS));

const countSchema = z.object({ month: z.string().nullable(), status: z.string(), rows: z.int() });

/** The dry-run report of the last check, stored in imports.stats.report. */
export const reportSchema = z.object({
  months: z.array(countSchema),
  payouts: z.array(countSchema),
  unresolved: z.array(
    z.object({
      field: z.enum(['agent', 'source', 'status', 'payout', 'products']),
      value: z.string(),
      rows: z.int(),
    }),
  ),
  duplicateRows: z.int(),
});

/** Totals from the last check of an import, stored in imports.stats. */
export const statsSchema = z.object({
  create: z.int().default(0),
  update: z.int().default(0),
  unchanged: z.int().default(0),
  warnings: z.int().default(0),
  errors: z.int().default(0),
  usesUnconfirmedPolicy: z.boolean().default(false),
  /** Absent for imports checked before 0.20.0. */
  report: reportSchema.optional(),
});
export type ImportStats = z.infer<typeof statsSchema>;

/** What the commit did with a row, stored in import_rows.result and used to undo it. */
export const rowResultSchema = z.object({
  action: z.enum(['create', 'update', 'unchanged']),
  orderId: z.string().optional(),
  before: z
    .object({
      service: z.string(),
      /** Absent in results saved before configurable statuses. */
      statusId: z.string().optional(),
      commission: z.string(),
      filled: z.array(z.string()),
    })
    .optional(),
  /** What the order looked like once the row was saved, for the count check. Absent before 0.20.0. */
  saved: z.object({ month: z.string(), service: z.string(), commission: z.string() }).optional(),
});
export type RowResult = z.infer<typeof rowResultSchema>;

export const readMapping = (value: unknown): ColumnMapping => mappingSchema.parse(value);

export const importOptions = (row: Pick<Import, 'saleMonth'>): ImportOptions => ({
  saleMonth: row.saleMonth && toIsoDate(row.saleMonth),
});

export function viewImport(row: Import): ImportView {
  const { usesUnconfirmedPolicy, create, update, unchanged, warnings, errors } = statsSchema.parse(
    row.stats ?? {},
  );
  const counts = { create, update, unchanged, warnings, errors };
  const mapping = readMapping(row.mapping);
  return {
    id: row.id,
    version: row.version,
    fileName: row.fileName,
    saleMonth: row.saleMonth && toIsoDate(row.saleMonth).slice(0, 7),
    status: row.status,
    mapping,
    missingColumns: missingColumns(mapping, importOptions(row)),
    rowCount: row.rowCount,
    committedRows: row.checkpointRow,
    counts,
    usesUnconfirmedPolicy,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    committedAt: row.committedAt?.toISOString() ?? null,
  };
}
