import type { api, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { compareReading, type AgreementFields } from '@crm/domain';
import { fieldsOf } from './agreement-view.js';
import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { customerName, toIsoDate } from '../common/format.js';
import { scopedOrders } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';

type OrderAgreement = ResponseOf<typeof api.orderAgreements.reread>;

/** Readings shown per agreement; older ones stay in the database. */
const READINGS_SHOWN = 10;

const itemSelect = {
  id: true,
  fileId: true,
  createdAt: true,
  rereadRequestedAt: true,
  rereadError: true,
  file: { select: { originalName: true, purgedAt: true } },
  runs: {
    where: { deletedAt: null },
    orderBy: { id: 'desc' },
    take: READINGS_SHOWN,
    select: {
      id: true,
      method: true,
      template: true,
      parserVersion: true,
      text: true,
      fields: true,
      purgedAt: true,
      createdAt: true,
    },
  },
} satisfies Prisma.AgreementItemSelect;

type ItemRow = Prisma.AgreementItemGetPayload<{ select: typeof itemSelect }>;

const orderSelect = {
  id: true,
  saleDate: true,
  orderNumber: true,
  account: { select: { number: true } },
  customer: {
    select: { firstName: true, lastName: true, legalName: true, phone: true, email: true },
  },
  serviceAddress: { select: { street: true, city: true, province: true, postalCode: true } },
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

/** The order's agreements with their raw text, compared with the order (spec §6.3 rules 4 and 7). */
@Injectable()
export class OrderAgreementsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list(orderId: string, actor: Actor): Promise<{ items: OrderAgreement[] }> {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.findOrder(tx, orderId, actor);
      const items = await tx.agreementItem.findMany({
        where: { orderId, deletedAt: null, status: 'confirmed' },
        orderBy: { id: 'asc' },
        select: itemSelect,
      });
      // The text is personal data, like an unmasked contact.
      await audit(tx, actor, 'agreement.text_viewed', 'order', orderId, {
        agreements: items.length,
      });
      return { items: items.map((item) => view(item, order)) };
    });
  }

  async reread(orderId: string, itemId: string, actor: Actor): Promise<OrderAgreement> {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.findOrder(tx, orderId, actor);
      const item = await tx.agreementItem.findFirst({
        where: { id: itemId, orderId, deletedAt: null, status: 'confirmed' },
        select: { rereadRequestedAt: true, file: { select: { purgedAt: true } } },
      });
      if (!item) throw new ApiError('not_found');
      if (item.file.purgedAt) throw new ApiError('agreement_file_removed');
      if (!item.rereadRequestedAt) {
        await tx.agreementItem.updateMany({
          where: { id: itemId, rereadRequestedAt: null },
          data: {
            rereadRequestedAt: new Date(),
            rereadError: null,
            attempts: 0,
            version: { increment: 1 },
          },
        });
        await audit(tx, actor, 'agreement.reread_requested', 'agreement_item', itemId, {
          orderId,
        });
      }
      const row = await tx.agreementItem.findUniqueOrThrow({
        where: { id: itemId },
        select: itemSelect,
      });
      return view(row, order);
    });
  }

  private async findOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    actor: Actor,
  ): Promise<OrderRow> {
    const order = await tx.order.findFirst({
      where: { AND: [scopedOrders(actor), { id: orderId, deletedAt: null }] },
      select: orderSelect,
    });
    if (!order) throw new ApiError('not_found');
    return order;
  }
}

function view(item: ItemRow, order: OrderRow): OrderAgreement {
  const saved = {
    customerName: customerName(order.customer),
    accountNumber: order.account?.number ?? null,
    orderNumber: order.orderNumber,
    phone: order.customer.phone,
    email: order.customer.email,
    address: order.serviceAddress,
    saleDate: toIsoDate(order.saleDate),
  };
  return {
    itemId: item.id,
    fileId: item.fileId,
    fileName: item.file.originalName,
    uploadedAt: item.createdAt.toISOString(),
    fileRemoved: item.file.purgedAt !== null,
    rereadRequestedAt: item.rereadRequestedAt?.toISOString() ?? null,
    rereadError: item.rereadError,
    readings: item.runs.map((run) => {
      const fields = run.purgedAt === null ? fieldsOf(run) : null;
      return {
        id: run.id,
        method: run.method,
        template: run.template as AgreementFields['template'],
        parserVersion: run.parserVersion,
        readAt: run.createdAt.toISOString(),
        purged: run.purgedAt !== null,
        text: run.purgedAt === null ? run.text : '',
        differences: fields ? compareReading(fields, saved) : [],
      };
    }),
  };
}
