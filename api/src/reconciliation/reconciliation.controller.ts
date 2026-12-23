import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route, type UploadedFile } from '../common/route.js';
import { XLSX_TYPE } from '../common/xlsx.js';
import { ReconciliationService } from './reconciliation.service.js';

const { reconciliation } = api;
type Req<K extends keyof typeof reconciliation> = RequestOf<(typeof reconciliation)[K]>;
type Res<K extends keyof typeof reconciliation> = ResponseOf<(typeof reconciliation)[K]>;
interface Versioned {
  version: number;
}

@Controller()
export class ReconciliationController {
  constructor(@Inject(ReconciliationService) private readonly service: ReconciliationService) {}

  @Route(reconciliation.providers)
  providers(): Promise<Res<'providers'>> {
    return this.service.providers();
  }

  @Route(reconciliation.upload)
  upload(
    @Input() { query, file }: Req<'upload'> & { file: UploadedFile },
    @CurrentActor() actor: Actor,
  ): Promise<Res<'upload'>> {
    return this.service.upload(query, file, actor);
  }

  @Route(reconciliation.list)
  list(@Input() { query }: Req<'list'>): Promise<Res<'list'>> {
    return this.service.list(query);
  }

  @Route(reconciliation.get)
  get(@Input() { params }: Req<'get'>): Promise<Res<'get'>> {
    return this.service.get(params.id);
  }

  @Route(reconciliation.setMapping)
  setMapping(
    @Input() { params, body, version }: Req<'setMapping'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Promise<Res<'setMapping'>> {
    return this.service.setMapping(params.id, body, version, actor);
  }

  @Route(reconciliation.rows)
  rows(@Input() { params, query }: Req<'rows'>): Promise<Res<'rows'>> {
    return this.service.rows(params.id, query);
  }

  @Route(reconciliation.planChanges)
  planChanges(@Input() { params, query }: Req<'planChanges'>): Promise<Res<'planChanges'>> {
    return this.service.planList(params.id, 'changes', query);
  }

  @Route(reconciliation.planReviews)
  planReviews(@Input() { params, query }: Req<'planReviews'>): Promise<Res<'planReviews'>> {
    return this.service.planList(params.id, 'reviews', query);
  }

  @Route(reconciliation.planMissing)
  planMissing(@Input() { params, query }: Req<'planMissing'>): Promise<Res<'planMissing'>> {
    return this.service.planList(params.id, 'missing', query);
  }

  @Route(reconciliation.matchRow)
  matchRow(
    @Input() { params, body, version }: Req<'matchRow'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Promise<Res<'matchRow'>> {
    return this.service.matchRow(params.id, params.rowId, body.orderId, version, actor);
  }

  @Route(reconciliation.apply)
  apply(
    @Input() { params, version }: Req<'apply'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Promise<Res<'apply'>> {
    return this.service.apply(params.id, version, actor);
  }

  @Route(reconciliation.missingReport)
  async missingReport(
    @Input() { params }: Req<'missingReport'>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const file = await this.service.missingReport(params.id, actor);
    void reply
      .header('content-type', XLSX_TYPE)
      .header('content-disposition', 'attachment; filename="missing-sales.xlsx"');
    return file;
  }
}
