import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { AgentPayService } from './agent-pay.service.js';

const { agentPay } = api;
type Req<K extends keyof typeof agentPay> = RequestOf<(typeof agentPay)[K]>;
type Res<K extends keyof typeof agentPay> = Promise<ResponseOf<(typeof agentPay)[K]>>;
interface Keyed {
  idempotencyKey: string;
}

@Controller()
export class AgentPayController {
  constructor(@Inject(AgentPayService) private readonly service: AgentPayService) {}

  @Route(agentPay.rates)
  rates(@Input() input: Req<'rates'>): Res<'rates'> {
    return this.service.rates(input);
  }

  @Route(agentPay.setRate)
  setRate(@Input() input: Req<'setRate'>, @CurrentActor() actor: Actor): Res<'setRate'> {
    return this.service.setRate(input, actor);
  }

  @Route(agentPay.summary)
  summary(@Input() input: Req<'summary'>): Res<'summary'> {
    return this.service.summary(input);
  }

  @Route(agentPay.statement)
  statement(@Input() input: Req<'statement'>): Res<'statement'> {
    return this.service.statement(input);
  }

  @Route(agentPay.entries)
  entries(@Input() input: Req<'entries'>): Res<'entries'> {
    return this.service.entries(input);
  }

  @Route(agentPay.waiting)
  waiting(@Input() input: Req<'waiting'>): Res<'waiting'> {
    return this.service.waiting(input);
  }

  @Route(agentPay.recordPayment)
  recordPayment(
    @Input() input: Req<'recordPayment'> & Keyed,
    @CurrentActor() actor: Actor,
  ): Res<'recordPayment'> {
    return this.service.recordPayment(input, actor, input.idempotencyKey);
  }

  @Route(agentPay.addAdjustment)
  addAdjustment(
    @Input() input: Req<'addAdjustment'> & Keyed,
    @CurrentActor() actor: Actor,
  ): Res<'addAdjustment'> {
    return this.service.addAdjustment(input, actor, input.idempotencyKey);
  }

  @Route(agentPay.export)
  async export(
    @Input() input: Req<'export'>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const csv = await this.service.exportCsv(input, actor);
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="agent-pay-${input.query.month}.csv"`);
    return csv;
  }
}
