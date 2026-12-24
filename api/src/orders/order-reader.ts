import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { SERVICE_STATUSES, statusFlags } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { auditMany } from '../common/audit.js';
import { addDays, businessToday, toDate } from '../common/format.js';
import { decodeCursor, toPage } from '../common/paging.js';
import { scopedOrders } from '../common/scope.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import {
  detailOrder,
  OPEN_EXCEPTION,
  orderDetailInclude,
  orderInclude,
  summarizeOrder,
  type OrderDetail,
} from './order-view.js';
import { toDbType } from './order-type.js';
import { loadStatusBook } from './status-book.js';

type ListQuery = RequestOf<typeof api.orders.list>['query'];
export type OrderFilters = Omit<ListQuery, 'cursor' | 'limit' | 'sort'>;
type Timeline = ResponseOf<typeof api.orders.timeline>;

export const orderWhere = (filters: OrderFilters, actor: Actor): Prisma.OrderWhereInput => ({
  AND: [scopedOrders(actor), filterWhere(filters, actor)],
});

function filterWhere(filters: OrderFilters, actor: Actor): Prisma.OrderWhereInput {
  const { saleFrom, saleTo, installFrom, installTo } = filters;
  return {
    deletedAt: null,
    serviceStatus: filters.serviceStatus,
    statusId: filters.statusId,
    orderType: filters.orderType && toDbType(filters.orderType),
    commissionStatus: filters.commissionStatus,
    agentId: filters.agentId,
    sourceId: filters.sourceId,
    assignedEmployeeId: filters.assignedEmployeeId,
    saleDate: { gte: saleFrom && toDate(saleFrom), lte: saleTo && toDate(saleTo) },
    ...((installFrom ?? installTo) && {
      installDate: { gte: installFrom && toDate(installFrom), lte: installTo && toDate(installTo) },
    }),
    ...(filters.search && searchWhere(filters.search, contactSearch(filters.search, actor))),
    ...(filters.productId && {
      lines: { some: { productId: filters.productId, deletedAt: null } },
    }),
    ...(filters.province && { serviceAddress: { province: filters.province } }),
    ...(filters.hasExceptions !== undefined && {
      exceptions: filters.hasExceptions ? { some: OPEN_EXCEPTION } : { none: OPEN_EXCEPTION },
    }),
  };
}

/** Phone digits are searched only when the text is a phone number in any format. */
const PHONE_TEXT = /^[\d\s().+-]+$/;
const MIN_PHONE_DIGITS = 4;

export type ContactSearch = 'phone' | 'email' | null;

/**
 * What a search text looks for among contact details: a phone number in any format (at least 4
 * digits), an email (it holds "@"), or neither. Only users who may see contact details search
 * them: for anyone else a match would reveal a hidden contact without the audit an unmask
 * writes, and a token could test numbers one by one.
 */
export function contactSearch(search: string, actor: Actor): ContactSearch {
  if (!can(actor, 'customers.unmask') || actor.apiTokenId) return null;
  if (search.includes('@')) return 'email';
  if (PHONE_TEXT.test(search) && search.replace(/\D/g, '').length >= MIN_PHONE_DIGITS)
    return 'phone';
  return null;
}

/** Whether a customer's own phone or email is what a contact search found. */
function matchesContact(
  customer: { phone: string | null; email: string | null },
  search: string,
  contact: Exclude<ContactSearch, null>,
): boolean {
  return contact === 'email'
    ? Boolean(customer.email?.includes(search.toLowerCase()))
    : Boolean(customer.phone?.includes(search.replace(/\D/g, '')));
}

/** Name, account or order number, and the customer's phone or email when `contact` says so. */
export function searchWhere(search: string, contact: ContactSearch): Prisma.OrderWhereInput {
  const text = search.toLowerCase();
  const byContact: Prisma.CustomerWhereInput | null =
    contact === 'email'
      ? { email: { contains: text } }
      : contact === 'phone'
        ? { phone: { contains: search.replace(/\D/g, '') } }
        : null;
  return byContact
    ? { OR: [{ searchText: { contains: text } }, { customer: byContact }] }
    : { searchText: { contains: text } };
}

/** Stages whose orders still wait for an install (statusFlags isOpen). */
const OPEN_STAGES = SERVICE_STATUSES.filter((stage) => statusFlags(stage).isOpen);
/** A board covers at most 31 days; this keeps a crowded month whole. */
const BOARD_LIMIT = 2000;
const PAST_DUE_LIMIT = 200;

@Injectable()
export class OrderReader {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** Counts by meaning, never by status name, so renamed statuses count the same. */
  async counts(filters: OrderFilters, actor: Actor): Promise<ResponseOf<typeof api.orders.counts>> {
    const groups = await this.prisma.order.groupBy({
      by: ['serviceStatus'],
      where: orderWhere(filters, actor),
      _count: { _all: true },
    });
    const result = { total: 0, open: 0, installed: 0, cancelled: 0 };
    for (const group of groups) {
      const count = group._count._all;
      const flags = statusFlags(group.serviceStatus);
      result.total += count;
      if (flags.isOpen) result.open += count;
      if (flags.isInstalled) result.installed += count;
      if (flags.isCancelled) result.cancelled += count;
    }
    return result;
  }

  async installBoard(
    range: { from: string; to: string },
    actor: Actor,
  ): Promise<ResponseOf<typeof api.orders.installBoard>> {
    const today = businessToday(this.config.businessTimeZone);
    const open = {
      AND: [scopedOrders(actor), { deletedAt: null, serviceStatus: { in: OPEN_STAGES } }],
    } satisfies Prisma.OrderWhereInput;
    const inRange = {
      AND: [open, { installDate: { gte: toDate(range.from), lte: toDate(range.to) } }],
    } satisfies Prisma.OrderWhereInput;
    const late = { AND: [open, { installDate: { lt: toDate(today) } }] };
    const [statuses, items, total, pastDue, pastDueTotal] = await Promise.all([
      loadStatusBook(this.prisma),
      this.prisma.order.findMany({
        where: inRange,
        orderBy: [{ installDate: 'asc' }, { id: 'asc' }],
        take: BOARD_LIMIT,
        include: orderInclude,
      }),
      this.prisma.order.count({ where: inRange }),
      this.prisma.order.findMany({
        where: late,
        orderBy: [{ installDate: 'asc' }, { id: 'asc' }],
        take: PAST_DUE_LIMIT,
        include: orderInclude,
      }),
      this.prisma.order.count({ where: late }),
    ]);
    const view = (order: (typeof items)[number]) => summarizeOrder(order, statuses);
    return {
      today,
      items: items.map(view),
      total,
      pastDue: pastDue.map(view),
      pastDueTotal,
    };
  }

  /** The install board's counts alone, for the dashboard: no order is read. */
  async installCounts(actor: Actor): Promise<ResponseOf<typeof api.orders.installCounts>> {
    const today = businessToday(this.config.businessTimeZone);
    const tomorrow = addDays(today, 1);
    const open = {
      AND: [scopedOrders(actor), { deletedAt: null, serviceStatus: { in: OPEN_STAGES } }],
    } satisfies Prisma.OrderWhereInput;
    const on = (date: string) => ({ AND: [open, { installDate: toDate(date) }] });
    const [todayCount, tomorrowCount, pastDue] = await Promise.all([
      this.prisma.order.count({ where: on(today) }),
      this.prisma.order.count({ where: on(tomorrow) }),
      this.prisma.order.count({ where: { AND: [open, { installDate: { lt: toDate(today) } }] } }),
    ]);
    return { today, tomorrow, todayCount, tomorrowCount, pastDue };
  }

  async list(query: ListQuery, actor: Actor): Promise<ResponseOf<typeof api.orders.list>> {
    const { cursor, limit, sort, ...filters } = query;
    const field = sortField(sort);
    const direction = sort.startsWith('-') ? 'desc' : 'asc';
    const [statuses, rows] = await Promise.all([
      loadStatusBook(this.prisma),
      this.prisma.order.findMany({
        where: { AND: [orderWhere(filters, actor), cursor ? after(cursor, field, direction) : {}] },
        orderBy: [
          // Orders with no install date come last both ways, on PostgreSQL and MySQL alike.
          field === 'installDate'
            ? { installDate: { sort: direction, nulls: 'last' } }
            : { [field]: direction },
          { id: direction },
        ],
        take: limit + 1,
        include: orderInclude,
      }),
    ]);
    const page = toPage(
      rows,
      limit,
      (row) => summarizeOrder(row, statuses),
      (row) => row[field]?.toISOString() ?? '',
    );
    const search = filters.search;
    const contact = search ? contactSearch(search, actor) : null;
    const found =
      search && contact
        ? rows.slice(0, limit).filter((row) => matchesContact(row.customer, search, contact))
        : [];
    if (contact && found.length > 0) {
      // Finding an order by its phone or email tells who holds them, like an unmask. The search
      // text is personal data, so the entry names only the kind of search.
      await auditMany(
        this.prisma,
        actor,
        'orders.contact_searched',
        'order',
        found.map((row) => ({ entityId: row.id, diff: { by: contact } })),
      );
    }
    return page;
  }

  /** Pass scopedOrders(actor) for a user's read, or {} after a change the user was allowed. */
  async get(
    id: string,
    scope: Prisma.OrderWhereInput,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<OrderDetail> {
    const order = await tx.order.findFirst({
      where: { AND: [scope, { id, deletedAt: null }] },
      include: orderDetailInclude,
    });
    if (!order) throw new ApiError('not_found');
    return detailOrder(order, await loadStatusBook(tx));
  }

  async timeline(orderId: string, actor: Actor): Promise<Timeline> {
    const order = await this.prisma.order.findFirst({
      where: { AND: [scopedOrders(actor), { id: orderId, deletedAt: null }] },
      select: {
        serviceEvents: {
          include: {
            fromStatusRef: { select: { name: true } },
            toStatusRef: { select: { name: true } },
          },
        },
        // Provider payments are the dealer's commission.
        payoutEvents: can(actor, 'commission.view_dealer'),
        notes: { where: { deletedAt: null } },
      },
    });
    if (!order) throw new ApiError('not_found');
    // The result type ignores the permission switch above, so the list may be absent.
    const payouts = (order.payoutEvents as typeof order.payoutEvents | undefined) ?? [];
    const users = await this.prisma.user.findMany({
      where: {
        id: {
          in: [...order.serviceEvents, ...payouts, ...order.notes].map((e) => e.createdById),
        },
      },
      select: { id: true, displayName: true },
    });
    const names = new Map(users.map((user) => [user.id, user.displayName]));
    const empty = {
      from: null,
      to: null,
      fromName: null,
      toName: null,
      forced: false,
      amountCents: null,
      payPeriod: null,
      reference: null,
      legacyValue: null,
      parentId: null,
    };
    const items: Timeline['items'] = [
      ...order.serviceEvents.map((e) => ({
        ...empty,
        id: e.id,
        kind: 'service' as const,
        at: e.occurredAt.toISOString(),
        recordedAt: e.createdAt.toISOString(),
        actor: names.get(e.createdById) ?? '',
        from: e.fromStatus,
        to: e.toStatus,
        fromName: e.fromStatusRef?.name ?? null,
        toName: e.toStatusRef?.name ?? null,
        forced: e.forced,
        origin: e.origin,
        text: e.reason,
      })),
      ...payouts.map((e) => ({
        id: e.id,
        kind: 'payout' as const,
        at: e.occurredAt.toISOString(),
        recordedAt: e.createdAt.toISOString(),
        actor: names.get(e.createdById) ?? '',
        from: e.fromStatus,
        to: e.toStatus,
        fromName: null,
        toName: null,
        forced: e.forced,
        origin: e.origin,
        text: e.reason,
        amountCents: e.amountCents === null ? null : Number(e.amountCents),
        payPeriod: e.payPeriod,
        reference: e.reference,
        legacyValue: e.legacyValue,
        parentId: null,
      })),
      ...order.notes.map((note) => ({
        ...empty,
        id: note.id,
        kind: 'note' as const,
        at: note.createdAt.toISOString(),
        recordedAt: note.createdAt.toISOString(),
        actor: names.get(note.createdById) ?? '',
        origin: 'user' as const,
        text: note.body,
        parentId: note.parentId,
      })),
    ];
    // Ids sort by creation time, which settles entries with the same moment.
    items.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    return { items };
  }
}

type SortField = 'saleDate' | 'installDate' | 'createdAt';

const sortField = (sort: ListQuery['sort']): SortField =>
  sort.endsWith('saleDate')
    ? 'saleDate'
    : sort.endsWith('installDate')
      ? 'installDate'
      : 'createdAt';

/** An empty cursor value is a row without an install date: only such rows follow it. */
function after(
  cursor: string,
  field: SortField,
  direction: 'asc' | 'desc',
): Prisma.OrderWhereInput {
  const [value, id] = decodeCursor(cursor);
  const beyond = direction === 'desc' ? 'lt' : 'gt';
  if (value === '' && field === 'installDate') return { installDate: null, id: { [beyond]: id } };
  const at = new Date(value);
  if (Number.isNaN(at.getTime()))
    throw new ApiError('validation_failed', 'The cursor is not valid.');
  return {
    OR: [
      { [field]: { [beyond]: at } },
      { [field]: at, id: { [beyond]: id } },
      ...(field === 'installDate' ? [{ installDate: null }] : []),
    ],
  };
}
