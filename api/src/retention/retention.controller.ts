import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { RetentionService } from './retention.service.js';

const { retention } = api;

@Controller()
export class RetentionController {
  constructor(@Inject(RetentionService) private readonly service: RetentionService) {}

  @Route(retention.summary)
  summary(): Promise<ResponseOf<typeof retention.summary>> {
    return this.service.summary();
  }

  @Route(retention.due)
  due(
    @Input() { query }: RequestOf<typeof retention.due>,
  ): Promise<ResponseOf<typeof retention.due>> {
    return this.service.due(query);
  }

  @Route(retention.purge)
  purge(
    @Input() { body }: RequestOf<typeof retention.purge>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof retention.purge>> {
    return this.service.purgeDue(body, actor);
  }

  @Route(retention.request)
  request(
    @Input() { body }: RequestOf<typeof retention.request>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof retention.request>> {
    return this.service.purgeRequest(body, actor);
  }
}
