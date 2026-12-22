import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { ApiTokensService } from './api-tokens.service.js';

const { apiTokens } = api;

@Controller()
export class ApiTokensController {
  constructor(@Inject(ApiTokensService) private readonly tokens: ApiTokensService) {}

  @Route(apiTokens.list)
  list(
    @Input() { query }: RequestOf<typeof apiTokens.list>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof apiTokens.list>> {
    return this.tokens.list(query, actor);
  }

  @Route(apiTokens.create)
  create(
    @Input() { body }: RequestOf<typeof apiTokens.create>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof apiTokens.create>> {
    return this.tokens.create(body, actor);
  }

  @Route(apiTokens.revoke)
  revoke(
    @Input() { params, version }: RequestOf<typeof apiTokens.revoke> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof apiTokens.revoke>> {
    return this.tokens.revoke(params.id, version, actor);
  }
}
