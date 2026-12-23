import type { api, RequestOf } from '@crm/contracts';
import { SYSTEM_USER_ID, type Prisma, type PrismaClient } from '@crm/db';
import {
  commissionAfterService,
  isOrderNumber,
  looksLikeCredentials,
  missingBookingContact,
  normalizePhone,
  transitionCommission,
  transitionStatus,
  type BusinessPolicy,
  type Override,
  type Result,
  type TransitionError,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { can, SYSTEM_ACTOR, type Actor } from '../common/actor.js';
import { ApiError, invalid } from '../common/api-error.js';
import { audit, changes } from '../common/audit.js';
import { toDate, toIsoDate } from '../common/format.js';
import { PolicyService, type Today } from '../common/policy.service.js';
import { lockRows } from '../common/row-locks.js';
import { scopedCustomers, scopedOrders } from '../common/scope.js';
import { accessInclude, accessOf, takesOrders } from '../common/user-access.js';
import { PRISMA } from '../common/tokens.js';
import { claimAccount } from './accounts.js';
import { buildSearchText, type OrderDetail } from './order-view.js';
import { OrderReader } from './order-reader.js';
import { LeadsService } from '../leads/leads.service.js';
import { Reconciler } from './reconciler.js';
import { inferredType, toDbType } from './order-type.js';
import { loadStatusBook, targetStatus } from './status-book.js';
import { setCommission, setService, updateOrder } from './status-writer.js';

type CreateInput = RequestOf<typeof api.orders.create>['body'];
type UpdateInput = RequestOf<typeof api.orders.update>['body'];
type TransitionInput = RequestOf<typeof api.orders.transition>['body'];
type PayoutInput = RequestOf<typeof api.orders.recordPayout>['body'];

const CLOCK_SKEW_MS = 60_000;

/** The idempotency key stored on the first service event of an order created with `key`. */
export const createKey = (actor: Actor, key: string): string => `create:${actor.userId}:${key}`;

export type AfterCreate = (tx: Prisma.TransactionClient, orderId: string) => Promise<void>;

export function toPhone(input: string): string {
  const phone = normalizePhone(input);
  if (!phone.ok) throw invalid('phone', 'The phone number is not valid');
  return phone.value;
}

function toOrderNumber(input: string, policy: BusinessPolicy): string {
  const value = input.trim().toUpperCase();
  if (isOrderNumber(value, policy)) return value;
  throw invalid(
    'orderNumber',
    /^K\d{7}$/.test(value)
      ? 'A K number is saved as an order number only once Business rules say so'
      : 'Use exactly 13 digits',
  );
}

function occurredAt(input: string | undefined): Date {
  const date = input ? new Date(input) : new Date();
  if (date.getTime() > Date.now() + CLOCK_SKEW_MS) {
    throw invalid('occurredAt', 'The time cannot be in the future');
  }
  return date;
}

function accept<T>(result: Result<T, TransitionError>): T {
  if (result.ok) return result.value;
  switch (result.error) {
    case 'override_not_permitted':
      throw new ApiError('forbidden', 'This needs the permission "orders.override".');
    case 'override_reason_required':
      throw new ApiError('override_reason_required');
    case 'same_status':
    case 'not_allowed':
      throw new ApiError('transition_not_allowed');
  }
}

@Injectable()
export class OrderWriter {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(OrderReader) private readonly reader: OrderReader,
    @Inject(Reconciler) private readonly reconciler: Reconciler,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  /**
   * `alsoInTransaction` runs inside the order's transaction once the order exists, so a caller can
   * save its own rows with the order or not at all. A replayed key returns the earlier order and
   * does not run it again.
   */
  create(
    input: CreateInput,
    actor: Actor,
    key: string,
    alsoInTransaction?: AfterCreate,
  ): Promise<OrderDetail> {
    const idempotencyKey = createKey(actor, key);
    return this.once(
      async () => {
        const event = await this.prisma.serviceEvent.findUnique({ where: { idempotencyKey } });
        // The key belongs to this user, so the replay shows what the first call showed.
        return event && this.reader.get(event.orderId, {});
      },
      () => this.createOrder(input, actor, idempotencyKey, alsoInTransaction),
    );
  }

  private createOrder(
    input: CreateInput,
    actor: Actor,
    idempotencyKey: string,
    alsoInTransaction: AfterCreate | undefined,
  ) {
    return this.change(async (tx, { policy, today }) => {
      const createdById = actor.userId;
      const { config } = policy;
      const agentId = creditedAgent(input.agentId, actor);
      const assignedEmployeeId = input.assignedEmployeeId
        ? await this.assignable(tx, input.assignedEmployeeId, actor)
        : actor.scope.kind === 'assigned'
          ? actor.userId
          : null;
      await this.checkReferences(tx, { ...input, agentId }, actor);
      const customer = await this.resolveCustomer(tx, input, actor);
      if (input.status === 'booked') this.requireContact(customer, config);
      if (input.duplicateReason && !can(actor, 'orders.override')) {
        throw new ApiError('forbidden', 'Saving a second order anyway needs "orders.override".');
      }
      const account = input.accountNumber
        ? await claimAccount(tx, {
            number: input.accountNumber,
            relatedOrderId: input.relatedOrderId,
            actorId: createdById,
            policy: config,
            overridden: Boolean(input.duplicateReason),
          })
        : null;
      const orderType = input.orderType
        ? toDbType(input.orderType)
        : await inferredType(
            tx,
            customer.type,
            input.lines.map((line) => line.productId),
          );
      const address =
        input.address &&
        (await tx.address.create({
          data: addressData(input.address, customer.id, createdById),
          select: { id: true },
        }));
      const orderNumber = input.orderNumber ? toOrderNumber(input.orderNumber, config) : null;
      const initial = (await loadStatusBook(tx)).defaultFor(input.status);
      const order = await tx.order.create({
        data: {
          customerId: customer.id,
          serviceAddressId: address?.id ?? null,
          accountId: account?.id ?? null,
          agentId,
          sourceId: input.sourceId,
          assignedEmployeeId,
          relatedOrderId: input.relatedOrderId ?? null,
          linkType: input.linkType ?? null,
          isRenewal: input.linkType === 'renewal',
          orderNumber,
          saleDate: toDate(input.saleDate),
          installDate: input.installDate ? toDate(input.installDate) : null,
          serviceStatus: input.status,
          statusId: initial.id,
          orderType,
          attributionRule: input.attributionRule,
          portalLogin: input.portalLogin ?? null,
          searchText: buildSearchText({
            customer,
            accountNumber: input.accountNumber?.toUpperCase() ?? null,
            orderNumber,
          }),
          createdById,
          lines: {
            create: input.lines.map((line, index) => ({
              productId: line.productId,
              quantity: line.quantity,
              monthlyPriceCents: line.monthlyPriceCents ?? null,
              detail: line.detail ?? null,
              isBase: index === 0,
              createdById,
            })),
          },
          serviceEvents: {
            create: {
              toStatus: input.status,
              toStatusId: initial.id,
              occurredAt: new Date(),
              origin: 'user',
              policyVersion: policy.version,
              idempotencyKey,
              createdById,
            },
          },
        },
        select: { id: true },
      });
      if (input.note) await this.insertNote(tx, order.id, input.note, actor);
      await this.flagSharedAccount(
        tx,
        order.id,
        account,
        account?.warn ? input.duplicateReason : null,
      );
      await audit(tx, actor, 'order.created', 'order', order.id, {
        status: input.status,
        ...(account?.warn && input.duplicateReason && { duplicateReason: input.duplicateReason }),
      });
      if (input.leadId) await this.leads.convert(tx, input.leadId, order.id, actor);
      if (alsoInTransaction) await alsoInTransaction(tx, order.id);
      await this.reconciler.checkOrder(tx, order.id, policy, today);
      return order.id;
    });
  }

  update(id: string, input: UpdateInput, version: number, actor: Actor): Promise<OrderDetail> {
    return this.change(async (tx, { policy, today }) => {
      const owner = await tx.order.findFirst({
        where: { AND: [scopedOrders(actor), { id, deletedAt: null }] },
        select: { customerId: true },
      });
      if (!owner) throw new ApiError('not_found');
      // The customer is read under a share lock: the search text below is rebuilt from its name,
      // and a purge committing in between would otherwise get the old name written back.
      await lockRows(tx, 'customers', [owner.customerId], 'share');
      const order = await tx.order.findFirst({
        where: { AND: [scopedOrders(actor), { id, deletedAt: null }] },
        include: { customer: true, account: true },
      });
      if (!order) throw new ApiError('not_found');
      if (order.version !== version) throw new ApiError('version_conflict');
      // Confirming the agent settles a credit question, which only an admin decides.
      const decidesCredit =
        input.confirmAgent === true || (input.agentId && input.agentId !== order.agentId);
      if (decidesCredit && !can(actor, 'orders.reassign_agent')) {
        throw new ApiError('forbidden', 'This needs the permission "orders.reassign_agent".');
      }
      const reassigns =
        input.assignedEmployeeId !== undefined &&
        input.assignedEmployeeId !== order.assignedEmployeeId;
      if (reassigns && input.assignedEmployeeId === null) requireAssign(actor);
      if (reassigns && input.assignedEmployeeId) {
        await this.assignable(tx, input.assignedEmployeeId, actor);
      }
      await this.checkReferences(tx, input, actor);

      const saleDate = input.saleDate ?? toIsoDate(order.saleDate);
      const installDate =
        input.installDate === undefined
          ? order.installDate && toIsoDate(order.installDate)
          : input.installDate;
      if (installDate && installDate < saleDate) {
        throw invalid('installDate', 'The install date cannot be before the sale date');
      }
      if (!installDate && ['scheduled', 'installed'].includes(order.serviceStatus)) {
        if (input.installDate === null) throw new ApiError('install_date_required');
      }
      const relatedOrderId =
        input.relatedOrderId === undefined ? order.relatedOrderId : input.relatedOrderId;
      const linkType = input.linkType === undefined ? order.linkType : input.linkType;
      if (Boolean(relatedOrderId) !== Boolean(linkType)) {
        throw invalid('linkType', 'relatedOrderId and linkType go together');
      }
      if (relatedOrderId === id) throw invalid('relatedOrderId', 'An order cannot link to itself');

      const accountNumber =
        input.accountNumber === undefined ? order.account?.number : input.accountNumber;
      const recheckAccount =
        input.accountNumber !== undefined || input.relatedOrderId !== undefined;
      const account =
        accountNumber && recheckAccount
          ? await claimAccount(tx, {
              number: accountNumber,
              orderId: id,
              relatedOrderId,
              actorId: actor.userId,
              policy: policy.config,
            })
          : null;
      if (input.address) await refusePurgedCustomer(tx, order.customerId);
      const address =
        input.address &&
        (await tx.address.create({
          data: addressData(input.address, order.customerId, actor.userId),
          select: { id: true },
        }));
      const orderNumber =
        input.orderNumber === undefined
          ? order.orderNumber
          : input.orderNumber && toOrderNumber(input.orderNumber, policy.config);

      const data = {
        saleDate: toDate(saleDate),
        installDate: installDate ? toDate(installDate) : null,
        orderNumber,
        sourceId: input.sourceId ?? order.sourceId,
        orderType: input.orderType ? toDbType(input.orderType) : order.orderType,
        agentId: input.agentId ?? order.agentId,
        assignedEmployeeId: reassigns
          ? (input.assignedEmployeeId ?? null)
          : order.assignedEmployeeId,
        attributionRule:
          input.agentId || input.confirmAgent ? ('manual' as const) : order.attributionRule,
        isRenewal: input.isRenewal ?? order.isRenewal,
        relatedOrderId,
        linkType,
        accountId: recheckAccount ? (account?.id ?? null) : order.accountId,
        serviceAddressId: address?.id ?? order.serviceAddressId,
      };
      await updateOrder(tx, order, {
        ...data,
        searchText: buildSearchText({
          customer: order.customer,
          accountNumber: accountNumber?.toUpperCase() ?? null,
          orderNumber,
        }),
      });
      await this.flagSharedAccount(tx, id, account);
      await audit(tx, actor, 'order.updated', 'order', id, changes(order, data));
      await this.reconciler.checkOrder(tx, id, policy, today);
      return id;
    });
  }

  transition(
    id: string,
    input: TransitionInput,
    actor: Actor,
    key: string,
    { notify = true }: { notify?: boolean } = {},
  ): Promise<OrderDetail> {
    const idempotencyKey = `service:${actor.userId}:${key}`;
    return this.once(
      async () => {
        const event = await this.prisma.serviceEvent.findUnique({ where: { idempotencyKey } });
        if (!event) return null;
        const sameTarget = input.toStatusId
          ? event.toStatusId === input.toStatusId
          : event.toStatus === input.to;
        if (event.orderId !== id || !sameTarget) throw new ApiError('idempotency_key_reused');
        return this.reader.get(id, scopedOrders(actor));
      },
      () =>
        this.change(async (tx, { policy, today }) => {
          const order = await tx.order.findFirst({
            where: { AND: [scopedOrders(actor), { id, deletedAt: null }] },
            include: { customer: true },
          });
          if (!order) throw new ApiError('not_found');
          const book = await loadStatusBook(tx);
          const from = book.current(order);
          const to = targetStatus(book, from, input);
          const { forced, changesStage } = accept(
            transitionStatus(from, to, book.edges, this.override(input, actor)),
          );
          const stage = to.stage;
          if (changesStage && stage === 'booked') {
            this.requireContact(order.customer, policy.config);
          }
          const installDate =
            input.installDate ?? (order.installDate && toIsoDate(order.installDate));
          if (['scheduled', 'installed'].includes(stage) && !installDate) {
            throw new ApiError('install_date_required');
          }
          if (installDate && installDate < toIsoDate(order.saleDate)) {
            throw invalid('installDate', 'The install date cannot be before the sale date');
          }
          if (stage === 'installed' && installDate && installDate > today) {
            throw invalid('installDate', 'An installed order cannot have a future install date');
          }
          const details = {
            actorId: actor.userId,
            policyVersion: policy.version,
            origin: 'user' as const,
            occurredAt: occurredAt(input.occurredAt),
            reason: input.reason ?? null,
          };
          const version = await setService(
            tx,
            { ...order, statusId: from.id },
            to,
            { ...details, forced, idempotencyKey, notify },
            { installDate: installDate ? toDate(installDate) : null },
          );
          // A step within a stage changes only the label; commission follows stages only.
          const commission = changesStage
            ? commissionAfterService(stage, order.commissionStatus)
            : order.commissionStatus;
          if (commission !== order.commissionStatus) {
            await setCommission(tx, { ...order, version }, commission, {
              ...details,
              origin: 'system',
              reason: `The order is ${stage}`,
            });
          }
          await audit(tx, actor, forced ? 'order.status_forced' : 'order.status', 'order', id, {
            from: order.serviceStatus,
            to: stage,
            fromStatus: from.name,
            toStatus: to.name,
            ...(input.reason && { reason: input.reason }),
          });
          await this.reconciler.checkOrder(tx, id, policy, today);
          return id;
        }),
    );
  }

  recordPayout(id: string, input: PayoutInput, actor: Actor, key: string): Promise<OrderDetail> {
    const idempotencyKey = `payout:${actor.userId}:${key}`;
    return this.once(
      async () => {
        const event = await this.prisma.payoutEvent.findUnique({ where: { idempotencyKey } });
        if (!event) return null;
        const amount = event.amountCents === null ? undefined : Number(event.amountCents);
        if (event.orderId !== id || event.toStatus !== input.to || amount !== input.amountCents) {
          throw new ApiError('idempotency_key_reused');
        }
        return this.reader.get(id, scopedOrders(actor));
      },
      () =>
        this.change(async (tx, { policy, today }) => {
          const order = await tx.order.findFirst({
            where: { AND: [scopedOrders(actor), { id, deletedAt: null }] },
          });
          if (!order) throw new ApiError('not_found');
          const { forced } = accept(
            transitionCommission(order.commissionStatus, input.to, this.override(input, actor)),
          );
          await setCommission(tx, order, input.to, {
            actorId: actor.userId,
            policyVersion: policy.version,
            origin: 'user',
            occurredAt: occurredAt(input.occurredAt),
            reason: input.reason ?? null,
            forced,
            idempotencyKey,
            amountCents: input.amountCents ?? null,
            payPeriod: input.payPeriod ?? null,
            reference: input.reference ?? null,
          });
          await audit(tx, actor, forced ? 'payout.forced' : 'payout.recorded', 'order', id, {
            from: order.commissionStatus,
            to: input.to,
            ...(input.amountCents !== undefined && { amountCents: input.amountCents }),
            ...(input.reason && { reason: input.reason }),
          });
          await this.reconciler.checkOrder(tx, id, policy, today);
          return id;
        }),
    );
  }

  async addNote(
    orderId: string,
    { body, parentId }: { body: string; parentId?: string | undefined },
    actor: Actor,
  ): Promise<{ id: string }> {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { AND: [scopedOrders(actor), { id: orderId, deletedAt: null }] },
        select: { id: true, customerId: true },
      });
      if (!order) throw new ApiError('not_found');
      await refusePurgedCustomer(tx, order.customerId);
      if (parentId) {
        const parent = await tx.note.findFirst({
          where: { id: parentId, orderId, deletedAt: null },
          select: { parentId: true },
        });
        if (!parent) throw invalid('parentId', 'That note is not on this order');
        if (parent.parentId) throw invalid('parentId', 'Answer the note that starts the thread');
      }
      const id = await this.insertNote(tx, orderId, body, actor, parentId ?? null);
      await audit(tx, actor, 'note.created', 'order', orderId, {
        noteId: id,
        ...(parentId ? { parentId } : {}),
      });
      return { id };
    });
  }

  private async insertNote(
    tx: Prisma.TransactionClient,
    orderId: string,
    body: string,
    actor: Actor,
    parentId: string | null = null,
  ): Promise<string> {
    if (looksLikeCredentials(body)) {
      throw invalid('note', 'Do not store a customer’s sign-in details');
    }
    const note = await tx.note.create({
      data: { orderId, parentId, body, createdById: actor.userId },
    });
    return note.id;
  }

  /** Runs a change in one transaction, then returns the order as it is afterwards. */
  private async change(
    work: (tx: Prisma.TransactionClient, context: Today) => Promise<string>,
  ): Promise<OrderDetail> {
    return this.prisma.$transaction(async (tx) => {
      const id = await work(tx, await this.policies.current(tx));
      // The change was allowed, so its result is shown even if it moved the order out of scope.
      return this.reader.get(id, {}, tx);
    });
  }

  /** Returns the earlier result when the same key was used before, also when two calls race. */
  private async once(
    findEarlier: () => Promise<OrderDetail | null>,
    run: () => Promise<OrderDetail>,
  ): Promise<OrderDetail> {
    const earlier = await findEarlier();
    if (earlier) return earlier;
    try {
      return await run();
    } catch (error) {
      const finished = await findEarlier();
      if (finished) return finished;
      throw error;
    }
  }

  private override(
    input: { force: boolean; reason?: string | undefined },
    actor: Actor,
  ): Override | undefined {
    if (!input.force) return undefined;
    return { permitted: can(actor, 'orders.override'), reason: input.reason ?? '' };
  }

  private requireContact(
    customer: { phone: string | null; email: string | null },
    policy: BusinessPolicy,
  ): void {
    const missing = missingBookingContact(customer, policy);
    if (missing.length > 0) {
      throw new ApiError(
        'contact_required',
        undefined,
        missing.map((path) => ({ path, message: 'Required before booking' })),
      );
    }
  }

  private async resolveCustomer(tx: Prisma.TransactionClient, input: CreateInput, actor: Actor) {
    if (input.customerId) {
      const customer = await tx.customer.findFirst({
        where: { AND: [scopedCustomers(actor), { id: input.customerId, deletedAt: null }] },
      });
      if (!customer) throw new ApiError('invalid_reference', 'The customer does not exist.');
      // Its personal data was removed on purpose (ADR 0013); a new order would need it again.
      if (customer.purgedAt) throw new ApiError('already_purged');
      return customer;
    }
    if (!input.customer) throw invalid('customer', 'Send either customerId or customer');
    const { type, firstName, lastName, legalName, phone, email } = input.customer;
    return tx.customer.create({
      data: {
        type,
        firstName: type === 'person' ? (firstName ?? null) : null,
        lastName: type === 'person' ? (lastName ?? null) : null,
        legalName: type === 'business' ? (legalName ?? null) : null,
        phone: phone ? toPhone(phone) : null,
        email: email?.toLowerCase() ?? null,
        createdById: actor.userId,
      },
    });
  }

  private async checkReferences(
    tx: Prisma.TransactionClient,
    input: {
      agentId?: string | undefined;
      sourceId?: string | undefined;
      relatedOrderId?: string | null | undefined;
      lines?: { productId: string }[];
    },
    actor: Actor,
  ): Promise<void> {
    const usable = { active: true, deletedAt: null };
    const require = (found: unknown, name: string) => {
      if (!found) throw new ApiError('invalid_reference', `The ${name} does not exist or is off.`);
    };
    if (input.agentId) {
      require(await tx.agent.findFirst({ where: { id: input.agentId, ...usable } }), 'agent');
    }
    if (input.sourceId) {
      const where = { id: input.sourceId, ...usable };
      require(await tx.leadSource.findFirst({ where }), 'lead source');
    }
    if (input.relatedOrderId) {
      const where = { AND: [scopedOrders(actor), { id: input.relatedOrderId, deletedAt: null }] };
      require(await tx.order.findFirst({ where, select: { id: true } }), 'related order');
    }
    if (input.lines) {
      const ids = [...new Set(input.lines.map((line) => line.productId))];
      const count = await tx.product.count({ where: { id: { in: ids }, ...usable } });
      require(count === ids.length, 'product');
    }
  }

  /** Checks that the actor may assign orders and that the user can take them. */
  private async assignable(
    tx: Prisma.TransactionClient,
    userId: string,
    actor: Actor,
  ): Promise<string> {
    requireAssign(actor);
    const user = await tx.user.findFirst({
      where: { id: userId, active: true, deletedAt: null, NOT: { id: SYSTEM_USER_ID } },
      include: accessInclude,
    });
    if (!user || !takesOrders(accessOf(user))) {
      throw new ApiError('invalid_reference', 'The user does not exist or cannot take orders.');
    }
    return user.id;
  }

  private async flagSharedAccount(
    tx: Prisma.TransactionClient,
    orderId: string,
    account: { warn: boolean } | null,
    overrideReason?: string | null,
  ): Promise<void> {
    if (!account?.warn) return;
    await tx.orderException.createMany({
      data: [
        {
          orderId,
          ruleCode: 'R7',
          severity: 'warning',
          ...(overrideReason && { details: { overrideReason } }),
          createdById: SYSTEM_ACTOR.userId,
        },
      ],
      skipDuplicates: true,
    });
  }
}

const addressData = (
  address: NonNullable<CreateInput['address']>,
  customerId: string,
  createdById: string,
) => ({
  ...address,
  unit: address.unit ?? null,
  customerId,
  createdById,
  rawText: [address.unit, address.street, address.city, `${address.province} ${address.postalCode}`]
    .filter(Boolean)
    .join(', '),
});

function requireAssign(actor: Actor): void {
  if (!can(actor, 'orders.assign')) {
    throw new ApiError('forbidden', 'This needs the permission "orders.assign".');
  }
}

/** An agent login always sells as its own agent; everyone else names the agent. */
function creditedAgent(requested: string | undefined, actor: Actor): string {
  const { scope } = actor;
  if (scope.kind === 'own') {
    if (!scope.agentId) throw new ApiError('forbidden', 'Your login is not linked to an agent.');
    if (requested && requested !== scope.agentId) {
      throw new ApiError('forbidden', 'You can create orders only for your own agent.');
    }
    return scope.agentId;
  }
  if (!requested) throw invalid('agentId', 'Choose the agent');
  return requested;
}

/**
 * A purged customer stays purged (ADR 0013): no new address or note may bring data back, so a
 * customer whose personal data was purged is refused. The share lock holds the customer row until
 * the order change commits: a purge running at the same moment either finishes first and this
 * refuses, or waits and then sees this change (retention.service lockForPurge).
 */
async function refusePurgedCustomer(tx: Prisma.TransactionClient, customerId: string) {
  await lockRows(tx, 'customers', [customerId], 'share');
  const customer = await tx.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { purgedAt: true },
  });
  if (customer.purgedAt) throw new ApiError('already_purged');
}
