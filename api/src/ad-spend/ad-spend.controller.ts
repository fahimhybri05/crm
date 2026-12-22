import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { SuggestionsService } from '../commission/suggestions.service.js';
import { AdSpendService } from './ad-spend.service.js';

const { adSpend, multiplierSuggestions } = api;
type Req<K extends keyof typeof adSpend> = RequestOf<(typeof adSpend)[K]>;
type Out<K extends keyof typeof adSpend> = Promise<ResponseOf<(typeof adSpend)[K]>>;
type SuggestReq<K extends keyof typeof multiplierSuggestions> = RequestOf<
  (typeof multiplierSuggestions)[K]
>;
type SuggestOut<K extends keyof typeof multiplierSuggestions> = Promise<
  ResponseOf<(typeof multiplierSuggestions)[K]>
>;

@Controller()
export class AdSpendController {
  constructor(
    @Inject(AdSpendService) private readonly service: AdSpendService,
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
  ) {}

  @Route(adSpend.list)
  list(@Input() input: Req<'list'>): Out<'list'> {
    return this.service.list(input);
  }

  @Route(adSpend.create)
  create(@Input() input: Req<'create'>, @CurrentActor() actor: Actor): Out<'create'> {
    return this.service.create(input, actor);
  }

  @Route(adSpend.update)
  update(
    @Input() input: Req<'update'> & { version: number },
    @CurrentActor() actor: Actor,
  ): Out<'update'> {
    return this.service.update(input, input.version, actor);
  }

  @Route(adSpend.importCsv)
  importCsv(@Input() input: Req<'importCsv'>, @CurrentActor() actor: Actor): Out<'importCsv'> {
    return this.service.importCsv(input, actor);
  }

  @Route(adSpend.performance)
  performance(
    @Input() input: Req<'performance'>,
    @CurrentActor() actor: Actor,
  ): Out<'performance'> {
    return this.service.performance(input, actor);
  }

  @Route(adSpend.performanceCsv)
  async performanceCsv(
    @Input() input: Req<'performanceCsv'>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    if (!can(actor, 'reports.export')) {
      throw new ApiError('forbidden', 'This needs the permission "reports.export".');
    }
    const csv = await this.service.performanceCsv(input, actor);
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header(
        'content-disposition',
        `attachment; filename="ad-performance-${input.query.from}-${input.query.to}.csv"`,
      );
    return csv;
  }

  @Route(multiplierSuggestions.list)
  suggested(@Input() input: SuggestReq<'list'>): SuggestOut<'list'> {
    return this.suggestions.list(input);
  }

  @Route(multiplierSuggestions.apply)
  applySuggestion(
    @Input() input: SuggestReq<'apply'>,
    @CurrentActor() actor: Actor,
  ): SuggestOut<'apply'> {
    return this.suggestions.apply(input, actor);
  }
}
