import type { api, ResponseOf } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { COMMISSION_TRANSITIONS, SERVICE_TRANSITIONS } from '@crm/domain';
import { customerName, maskEmail, maskPhone, toIsoDate } from '../common/format.js';
import { fromDbType } from './order-type.js';
import type { StatusBook } from './status-book.js';

export type OrderSummary = ResponseOf<typeof api.orders.list>['items'][number];
export type OrderDetail = ResponseOf<typeof api.orders.get>;

export const OPEN_EXCEPTION = {
  status: { in: ['open', 'in_progress'] },
  deletedAt: null,
} satisfies Prisma.OrderExceptionWhereInput;

export const orderInclude = {
  customer: true,
  account: { select: { number: true } },
  agent: { select: { id: true, code: true, displayName: true } },
  source: { select: { id: true, code: true, name: true } },
  serviceAddress: { select: { city: true, province: true, postalCode: true } },
  assignedEmployee: { select: { id: true, displayName: true } },
  lines: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' },
    select: { product: { select: { id: true, code: true, name: true } } },
  },
  _count: { select: { exceptions: { where: OPEN_EXCEPTION } } },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/** The detail page also lists attached files, by date only: file names can hold contact details. */
export const orderDetailInclude = {
  ...orderInclude,
  lines: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      quantity: true,
      detail: true,
      product: { select: { id: true, code: true, name: true } },
    },
  },
  files: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' },
    select: { id: true, createdAt: true },
  },
  lead: { select: { id: true } },
} satisfies Prisma.OrderInclude;
export type OrderDetailRow = Prisma.OrderGetPayload<{ include: typeof orderDetailInclude }>;

export const summarizeOrder = (order: OrderRow, statuses: StatusBook): OrderSummary => ({
  id: order.id,
  version: order.version,
  saleDate: toIsoDate(order.saleDate),
  installDate: order.installDate && toIsoDate(order.installDate),
  serviceStatus: order.serviceStatus,
  status: statuses.ref(order),
  commissionStatus: order.commissionStatus,
  orderType: fromDbType(order.orderType),
  isRenewal: order.isRenewal,
  provider: order.provider,
  orderNumber: order.orderNumber,
  accountNumber: order.account?.number ?? null,
  province: order.serviceAddress?.province ?? null,
  customer: {
    id: order.customer.id,
    name: customerName(order.customer),
    type: order.customer.type,
  },
  agent: { id: order.agent.id, code: order.agent.code, name: order.agent.displayName },
  source: order.source,
  products: order.lines.map((line) => line.product),
  openExceptions: order._count.exceptions,
  assignedEmployee: order.assignedEmployee && {
    id: order.assignedEmployee.id,
    name: order.assignedEmployee.displayName,
  },
});

export const detailOrder = (order: OrderDetailRow, statuses: StatusBook): OrderDetail => ({
  ...summarizeOrder(order, statuses),
  refFlag: order.refFlag,
  attributionRule: order.attributionRule,
  portalLogin: order.portalLogin,
  relatedOrderId: order.relatedOrderId,
  linkType: order.linkType,
  leadId: order.lead?.id ?? null,
  contact: { phone: maskPhone(order.customer.phone), email: maskEmail(order.customer.email) },
  address: order.serviceAddress && {
    city: order.serviceAddress.city,
    province: order.serviceAddress.province,
    postalCode: order.serviceAddress.postalCode?.slice(0, 3) ?? null,
  },
  allowedServiceStatuses: [...SERVICE_TRANSITIONS[order.serviceStatus]],
  allowedStatuses: statuses.allowedFrom(order),
  allowedCommissionStatuses: [...COMMISSION_TRANSITIONS[order.commissionStatus]],
  files: order.files.map((file) => ({ id: file.id, uploadedAt: file.createdAt.toISOString() })),
  lines: order.lines.map((line) => ({
    id: line.id,
    product: line.product,
    quantity: line.quantity,
    detail: line.detail,
  })),
  createdAt: order.createdAt.toISOString(),
  updatedAt: order.updatedAt.toISOString(),
});

/** Text for the search box. Accounts are also stored without dashes, so both spellings match. */
export const buildSearchText = (order: {
  customer: Parameters<typeof customerName>[0];
  accountNumber: string | null;
  orderNumber: string | null;
}): string =>
  [
    customerName(order.customer),
    order.accountNumber,
    order.accountNumber?.replaceAll('-', ''),
    order.orderNumber,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .slice(0, 700);
