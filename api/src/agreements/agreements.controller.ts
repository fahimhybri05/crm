import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route, type UploadedFile } from '../common/route.js';
import type { ItemDetail, ItemSummary } from './agreement-view.js';
import { AgreementsService } from './agreements.service.js';
import { OrderAgreementsService } from './order-agreements.service.js';

const { agreements } = api;
type Req<K extends keyof typeof agreements> = RequestOf<(typeof agreements)[K]>;
interface Versioned {
  version: number;
}

@Controller()
export class AgreementsController {
  constructor(@Inject(AgreementsService) private readonly service: AgreementsService) {}

  @Route(agreements.createBatch)
  createBatch(
    @Input() input: Req<'createBatch'>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof agreements.createBatch>> {
    return this.service.createBatch(input, actor);
  }

  @Route(agreements.upload)
  upload(
    @Input() { params, file }: Req<'upload'> & { file: UploadedFile },
    @CurrentActor() actor: Actor,
  ): Promise<ItemSummary> {
    return this.service.upload(params.id, file, actor);
  }

  @Route(agreements.list)
  list(
    @Input() input: Req<'list'>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof agreements.list>> {
    return this.service.list(input, actor);
  }

  @Route(agreements.counts)
  counts(@CurrentActor() actor: Actor): Promise<ResponseOf<typeof agreements.counts>> {
    return this.service.counts(actor);
  }

  @Route(agreements.get)
  get(@Input() { params }: Req<'get'>, @CurrentActor() actor: Actor): Promise<ItemDetail> {
    return this.service.get(params.id, actor);
  }

  @Route(agreements.confirm)
  confirm(
    @Input() input: Req<'confirm'> & Versioned & { idempotencyKey: string },
    @CurrentActor() actor: Actor,
  ): Promise<ItemDetail> {
    return this.service.confirm(input.params.id, input, input.version, input.idempotencyKey, actor);
  }

  @Route(agreements.skip)
  skip(
    @Input() { params, body, version }: Req<'skip'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Promise<ItemDetail> {
    return this.service.skip(params.id, body.reason, version, actor);
  }

  @Route(agreements.retry)
  retry(
    @Input() { params, version }: Req<'retry'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Promise<ItemDetail> {
    return this.service.retry(params.id, version, actor);
  }
}

const { orderAgreements } = api;

@Controller()
export class OrderAgreementsController {
  constructor(@Inject(OrderAgreementsService) private readonly service: OrderAgreementsService) {}

  @Route(orderAgreements.list)
  list(
    @Input() { params }: RequestOf<typeof orderAgreements.list>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orderAgreements.list>> {
    return this.service.list(params.id, actor);
  }

  @Route(orderAgreements.reread)
  reread(
    @Input() { params }: RequestOf<typeof orderAgreements.reread>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof orderAgreements.reread>> {
    return this.service.reread(params.id, params.itemId, actor);
  }
}
