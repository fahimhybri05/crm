import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { scopedOrders } from '../common/scope.js';
import { BulkOrders } from './bulk-orders.js';
import { OrderDeletion } from './order-deletion.js';
import { OrderReader } from './order-reader.js';
import type { OrderDetail } from './order-view.js';
import { OrderWriter } from './order-writer.js';

const { orders } = api;
interface Keyed {
  idempotencyKey: string;
}

@Controller()
export class OrdersController {
  constructor(
    @Inject(OrderReader) private readonly reader: OrderReader,
    @Inject(OrderWriter) private readonly writer: OrderWriter,
    @Inject(BulkOrders) private readonly bulkOrders: BulkOrders,
    @Inject(OrderDeletion) private readonly deletion: OrderDeletion,
  ) {}

  @Route(orders.deleted)
  deleted(
    @Input() { query }: RequestOf<typeof orders.deleted>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orders.deleted>> {
    return this.deletion.deleted(query, actor);
  }

  @Route(orders.remove)
  remove(
    @Input() { params, body, version }: RequestOf<typeof orders.remove> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    return this.deletion.remove(params.id, body.reason, version, actor);
  }

  @Route(orders.restore)
  restore(
    @Input() { params, body }: RequestOf<typeof orders.restore>,
    @CurrentActor() actor: Actor,
  ): Promise<OrderDetail> {
    return this.deletion.restore(params.id, body, actor);
  }

  @Route(orders.list)
  list(
    @Input() { query }: RequestOf<typeof orders.list>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orders.list>> {
    return this.reader.list(query, actor);
  }

  @Route(orders.counts)
  counts(
    @Input() { query }: RequestOf<typeof orders.counts>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orders.counts>> {
    return this.reader.counts(query, actor);
  }

  @Route(orders.installCounts)
  installCounts(@CurrentActor() actor: Actor): Promise<ResponseOf<typeof orders.installCounts>> {
    return this.reader.installCounts(actor);
  }

  @Route(orders.installBoard)
  installBoard(
    @Input() { query }: RequestOf<typeof orders.installBoard>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orders.installBoard>> {
    return this.reader.installBoard(query, actor);
  }

  @Route(orders.bulk)
  bulk(
    @Input() { body, idempotencyKey }: RequestOf<typeof orders.bulk> & Keyed,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orders.bulk>> {
    return this.bulkOrders.apply(body, actor, idempotencyKey);
  }

  @Route(orders.get)
  get(
    @Input() { params }: RequestOf<typeof orders.get>,
    @CurrentActor() actor: Actor,
  ): Promise<OrderDetail> {
    return this.reader.get(params.id, scopedOrders(actor));
  }

  @Route(orders.timeline)
  timeline(
    @Input() { params }: RequestOf<typeof orders.timeline>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orders.timeline>> {
    return this.reader.timeline(params.id, actor);
  }

  @Route(orders.create)
  create(
    @Input() { body, idempotencyKey }: RequestOf<typeof orders.create> & Keyed,
    @CurrentActor() actor: Actor,
  ): Promise<OrderDetail> {
    return this.writer.create(body, actor, idempotencyKey);
  }

  @Route(orders.update)
  update(
    @Input() { params, body, version }: RequestOf<typeof orders.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<OrderDetail> {
    return this.writer.update(params.id, body, version, actor);
  }

  @Route(orders.transition)
  transition(
    @Input() { params, body, idempotencyKey }: RequestOf<typeof orders.transition> & Keyed,
    @CurrentActor() actor: Actor,
  ): Promise<OrderDetail> {
    return this.writer.transition(params.id, body, actor, idempotencyKey);
  }

  @Route(orders.recordPayout)
  recordPayout(
    @Input() { params, body, idempotencyKey }: RequestOf<typeof orders.recordPayout> & Keyed,
    @CurrentActor() actor: Actor,
  ): Promise<OrderDetail> {
    return this.writer.recordPayout(params.id, body, actor, idempotencyKey);
  }

  @Route(orders.addNote)
  addNote(
    @Input() { params, body }: RequestOf<typeof orders.addNote>,
    @CurrentActor() actor: Actor,
  ): Promise<{ id: string }> {
    return this.writer.addNote(params.id, body, actor);
  }
}
