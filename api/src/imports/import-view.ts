import type { api, ResponseOf } from '@crm/contracts';
import type { Import } from '@crm/db';
import { IMPORT_FIELDS, missingColumns, type ColumnMapping } from '@crm/domain';
import { z } from 'zod';

export type ImportView = ResponseOf<typeof api.imports.get>;

export const mappingSchema = z.record(z.string(), z.enum(IMPORT_FIELDS));

/** Totals from the last check of an import, stored in imports.stats. */
export const statsSchema = z.object({
  create: z.int().default(0),
  update: z.int().default(0),
  unchanged: z.int().default(0),
  warnings: z.int().default(0),
  errors: z.int().default(0),
  usesUnconfirmedPolicy: z.boolean().default(false),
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
});
export type RowResult = z.infer<typeof rowResultSchema>;

export const readMapping = (value: unknown): ColumnMapping => mappingSchema.parse(value);

export function viewImport(row: Import): ImportView {
  const { usesUnconfirmedPolicy, ...counts } = statsSchema.parse(row.stats ?? {});
  const mapping = readMapping(row.mapping);
  return {
    id: row.id,
    version: row.version,
    fileName: row.fileName,
    status: row.status,
    mapping,
    missingColumns: missingColumns(mapping),
    rowCount: row.rowCount,
    committedRows: row.checkpointRow,
    counts,
    usesUnconfirmedPolicy,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    committedAt: row.committedAt?.toISOString() ?? null,
  };
}
