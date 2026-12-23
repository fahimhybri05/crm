import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { normalizePhone } from '@crm/domain';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError, invalid } from '../common/api-error.js';
import { audit, changes } from '../common/audit.js';
import { customerName, maskEmail, maskPhone } from '../common/format.js';
import { afterId, toPage } from '../common/paging.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { scopedCustomers, scopedOrders } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';
import { buildSearchText, orderInclude, summarizeOrder } from '../orders/order-view.js';
import { loadStatusBook } from '../orders/status-book.js';
import { toPhone } from '../orders/order-writer.js';

const { customers } = api;
type CustomerView = ResponseOf<typeof customers.update>;

/** Counts only the orders the actor may see, so the count reveals nothing else. */
const includeFor = (actor: Actor) =>
  ({
    _count: { select: { orders: { where: { AND: [scopedOrders(actor), { deletedAt: null }] } } } },
  }) satisfies Prisma.CustomerInclude;
type CustomerRow = Prisma.CustomerGetPayload<{ include: ReturnType<typeof includeFor> }>;

const view = (customer: CustomerRow): CustomerView => ({
  ...customer,
  name: customerName(customer),
  phone: maskPhone(customer.phone),
  email: maskEmail(customer.email),
  orderCount: customer._count.orders,
  purgedAt: customer.purgedAt?.toISOString() ?? null,
});

@Controller()
export class CustomersController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Route(customers.list)
  async list(
    @Input() { query }: RequestOf<typeof customers.list>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof customers.list>> {
    // A token could test numbers one by one without the audit a reveal writes.
    if (query.phone && actor.apiTokenId) {
      throw invalid('phone', 'API tokens cannot search customers by phone number.');
    }
    const phone = query.phone ? normalizePhone(query.phone) : null;
    if (phone && !phone.ok) throw invalid('phone', 'The phone number is not valid');
    const rows = await this.prisma.customer.findMany({
      where: {
        AND: [
          scopedCustomers(actor),
          {
            deletedAt: null,
            ...afterId(query.cursor),
            ...(phone?.ok && { phone: phone.value }),
            ...(query.search && {
              orders: {
                some: {
                  AND: [
                    scopedOrders(actor),
                    { deletedAt: null, searchText: { contains: query.search.toLowerCase() } },
                  ],
                },
              },
            }),
          },
        ],
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      include: includeFor(actor),
    });
    return toPage(rows, query.limit, view);
  }

  @Route(customers.get)
  async get(
    @Input() { params }: RequestOf<typeof customers.get>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof customers.get>> {
    const customer = await this.prisma.customer.findFirst({
      where: { AND: [scopedCustomers(actor), { id: params.id, deletedAt: null }] },
      include: {
        ...includeFor(actor),
        orders: {
          where: { AND: [scopedOrders(actor), { deletedAt: null }] },
          orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
          include: orderInclude,
        },
      },
    });
    if (!customer) throw new ApiError('not_found');
    const statuses = await loadStatusBook(this.prisma);
    return {
      ...view(customer),
      orders: customer.orders.map((order) => summarizeOrder(order, statuses)),
    };
  }

  @Route(customers.reveal)
  reveal(
    @Input() { params }: RequestOf<typeof customers.reveal>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof customers.reveal>> {
    return this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({
        where: { AND: [scopedCustomers(actor), { id: params.id, deletedAt: null }] },
        include: { addresses: { where: { deletedAt: null }, orderBy: { id: 'desc' } } },
      });
      if (!customer) throw new ApiError('not_found');
      await audit(tx, actor, 'customer.revealed', 'customer', customer.id);
      return {
        phone: customer.phone,
        email: customer.email,
        addresses: customer.addresses.map(({ id, rawText }) => ({ id, text: rawText })),
      };
    });
  }

  @Route(customers.update)
  update(
    @Input() { params, body, version }: RequestOf<typeof customers.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<CustomerView> {
    return this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({
        where: { AND: [scopedCustomers(actor), { id: params.id, deletedAt: null }] },
      });
      if (!customer) throw new ApiError('not_found');
      if (customer.purgedAt) throw new ApiError('already_purged');
      const wrongField =
        customer.type === 'person' ? body.legalName : (body.firstName ?? body.lastName);
      if (wrongField) throw invalid('type', `This field does not apply to a ${customer.type}`);
      const data = {
        ...body,
        ...(body.phone && { phone: toPhone(body.phone) }),
        ...(body.email && { email: body.email.toLowerCase() }),
      };
      const { count } = await tx.customer.updateMany({
        where: { id: customer.id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      const updated = await tx.customer.findUniqueOrThrow({
        where: { id: customer.id },
        include: {
          ...includeFor(actor),
          orders: {
            select: { id: true, orderNumber: true, account: { select: { number: true } } },
          },
        },
      });
      for (const order of updated.orders) {
        await tx.order.update({
          where: { id: order.id },
          data: {
            searchText: buildSearchText({
              customer: updated,
              accountNumber: order.account?.number ?? null,
              orderNumber: order.orderNumber,
            }),
          },
        });
      }
      await audit(tx, actor, 'customer.updated', 'customer', customer.id, changes(customer, data));
      return view(updated);
    });
  }
}
