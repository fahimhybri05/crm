import type { api, ResponseOf } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import {
  suggestProducts,
  type AgreementFields,
  type FileNameHint,
  type ProductSuggestion,
} from '@crm/domain';
import { can, type Actor } from '../common/actor.js';
import { toIsoDate } from '../common/format.js';

export type ItemSummary =
  ResponseOf<typeof api.agreements.get> extends infer D
    ? Omit<D, 'fields' | 'hint' | 'suggestions' | 'batch' | 'method'>
    : never;
export type ItemDetail = ResponseOf<typeof api.agreements.get>;

/**
 * Users who see every order and may see contact details see every upload; everyone else sees only
 * their own. An upload shows the customer's phone, email and address unmasked, so a role whose
 * contact details are masked (Data Entry) reviews only what it uploaded itself.
 */
export const scopedItems = (actor: Actor): Prisma.AgreementItemWhereInput =>
  actor.scope.kind === 'all' && can(actor, 'customers.unmask')
    ? { deletedAt: null }
    : { deletedAt: null, createdById: actor.userId };

export const itemInclude = {
  file: { select: { originalName: true, byteSize: true } },
  order: { select: { deletedAt: true } },
} satisfies Prisma.AgreementItemInclude;

export type ItemRow = Prisma.AgreementItemGetPayload<{ include: typeof itemInclude }>;

/** Stored JSON was written by this code from the parser's own type. */
export const fieldsOf = (row: { fields: Prisma.JsonValue }): AgreementFields | null => {
  const stored = row.fields as Partial<AgreementFields> | null;
  // Readings saved before a field existed lack it.
  return stored ? ({ orderType: null, portalLogin: null, ...stored } as AgreementFields) : null;
};

/** Display names of the uploaders, read once per page. */
export type Names = ReadonlyMap<string, string>;

export function summarizeItem(row: ItemRow, names: Names): ItemSummary {
  const fields = fieldsOf(row);
  return {
    id: row.id,
    version: row.version,
    batchId: row.batchId,
    status: row.status,
    fileId: row.fileId,
    fileName: row.file.originalName,
    byteSize: row.file.byteSize,
    uploadedAt: row.createdAt.toISOString(),
    uploadedBy: { id: row.createdById, name: names.get(row.createdById) ?? 'Unknown user' },
    template: fields?.template ?? null,
    customerName: fields?.customerName?.value ?? null,
    identifier: fields?.accountNumber?.value ?? fields?.orderNumber?.value ?? null,
    saleDate: fields?.saleDate?.value ?? null,
    error: row.error,
    sameFileAs: row.sameFileAs,
    duplicateOrderId: row.duplicateOrderId,
    orderId: row.orderId,
    orderDeleted: Boolean(row.order?.deletedAt),
  };
}

export function detailItem(
  row: ItemRow,
  names: Names,
  batch: { agentId: string | null; sourceId: string | null; saleDate: Date | null },
  method: 'text' | 'ocr' | null,
  aliases: ReadonlyMap<string, string>,
): ItemDetail {
  const fields = fieldsOf(row);
  const suggestions: ProductSuggestion[] = fields ? suggestProducts(fields.services, aliases) : [];
  return {
    ...summarizeItem(row, names),
    fields,
    hint: (row.hint as FileNameHint | null) ?? { name: null, phone: null },
    suggestions,
    batch: {
      agentId: batch.agentId,
      sourceId: batch.sourceId,
      saleDate: batch.saleDate ? toIsoDate(batch.saleDate) : null,
    },
    method,
  };
}
