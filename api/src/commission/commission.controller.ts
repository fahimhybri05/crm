import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { CommissionService } from './commission.service.js';
import { PeriodsService } from './periods.service.js';

const { commission } = api;
type Req<K extends keyof typeof commission> = RequestOf<(typeof commission)[K]>;
type Res<K extends keyof typeof commission> = Promise<ResponseOf<(typeof commission)[K]>>;
interface Versioned {
  version: number;
}
interface Keyed {
  idempotencyKey: string;
}

@Controller()
export class CommissionController {
  constructor(
    @Inject(CommissionService) private readonly service: CommissionService,
    @Inject(PeriodsService) private readonly periods: PeriodsService,
  ) {}

  @Route(commission.settings)
  settings(): Res<'settings'> {
    return this.service.settings();
  }

  @Route(commission.setProductMode)
  setProductMode(
    @Input() input: Req<'setProductMode'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Res<'setProductMode'> {
    return this.service.setProductMode(input, input.version, actor);
  }

  @Route(commission.setAgentPayout)
  setAgentPayout(
    @Input() input: Req<'setAgentPayout'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Res<'setAgentPayout'> {
    return this.service.setAgentPayout(input, input.version, actor);
  }

  @Route(commission.rateCard)
  rateCard(@Input() input: Req<'rateCard'>, @CurrentActor() actor: Actor): Res<'rateCard'> {
    return this.service.rateCard(input, actor);
  }

  @Route(commission.setRates)
  setRates(@Input() input: Req<'setRates'>, @CurrentActor() actor: Actor): Res<'setRates'> {
    return this.service.setRates(input, actor);
  }

  @Route(commission.multipliers)
  multipliers(@Input() input: Req<'multipliers'>): Res<'multipliers'> {
    return this.service.multipliers(input);
  }

  @Route(commission.createMultiplier)
  createMultiplier(
    @Input() input: Req<'createMultiplier'>,
    @CurrentActor() actor: Actor,
  ): Res<'createMultiplier'> {
    return this.service.createMultiplier(input, actor);
  }

  @Route(commission.updateMultiplier)
  updateMultiplier(
    @Input() input: Req<'updateMultiplier'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Res<'updateMultiplier'> {
    return this.service.updateMultiplier(input, input.version, actor);
  }

  @Route(commission.month)
  month(@Input() input: Req<'month'>): Res<'month'> {
    return this.service.month(input);
  }

  @Route(commission.lines)
  lines(@Input() input: Req<'lines'>, @CurrentActor() actor: Actor): Res<'lines'> {
    return this.service.lines(input, actor);
  }

  @Route(commission.recalculate)
  recalculate(
    @Input() input: Req<'recalculate'>,
    @CurrentActor() actor: Actor,
  ): Res<'recalculate'> {
    return this.service.recalculate(input, actor);
  }

  @Route(commission.closeMonth)
  closeMonth(@Input() input: Req<'closeMonth'>, @CurrentActor() actor: Actor): Res<'closeMonth'> {
    return this.periods.closeMonth(input, actor);
  }

  @Route(commission.reopenMonth)
  reopenMonth(
    @Input() input: Req<'reopenMonth'>,
    @CurrentActor() actor: Actor,
  ): Res<'reopenMonth'> {
    return this.periods.reopenMonth(input, actor);
  }

  @Route(commission.payouts)
  payouts(@Input() input: Req<'payouts'>, @CurrentActor() actor: Actor): Res<'payouts'> {
    return this.periods.payouts(input, actor);
  }

  @Route(commission.markPaid)
  markPaid(@Input() input: Req<'markPaid'> & Keyed, @CurrentActor() actor: Actor): Res<'markPaid'> {
    return this.periods.markPaid(input, actor, input.idempotencyKey);
  }

  @Route(commission.unmarkPaid)
  unmarkPaid(
    @Input() input: Req<'unmarkPaid'> & Versioned,
    @CurrentActor() actor: Actor,
  ): Res<'unmarkPaid'> {
    return this.periods.unmarkPaid(input, input.version, actor);
  }

  @Route(commission.dealerReport)
  dealerReport(@Input() input: Req<'dealerReport'>): Res<'dealerReport'> {
    return this.service.dealerReport(input);
  }

  @Route(commission.agentReport)
  async agentReport(
    @Input() input: Req<'agentReport'>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    if (!can(actor, 'reports.export')) {
      throw new ApiError('forbidden', 'This needs the permission "reports.export".');
    }
    const csv = await this.periods.agentReportCsv(input, actor);
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header(
        'content-disposition',
        `attachment; filename="agent-commission-${input.query.month}.csv"`,
      );
    return csv;
  }
}
