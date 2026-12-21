import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { SavedViews } from './saved-views.service.js';

const { savedViews } = api;

@Controller()
export class SavedViewsController {
  constructor(@Inject(SavedViews) private readonly views: SavedViews) {}

  @Route(savedViews.list)
  async list(
    @Input() { query }: RequestOf<typeof savedViews.list>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof savedViews.list>> {
    return { items: await this.views.list(actor, query.page) };
  }

  @Route(savedViews.create)
  create(
    @Input() { body }: RequestOf<typeof savedViews.create>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof savedViews.create>> {
    return this.views.create(actor, body);
  }

  @Route(savedViews.update)
  update(
    @Input()
    { params, body, version }: RequestOf<typeof savedViews.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof savedViews.update>> {
    return this.views.update(actor, params.id, version, body);
  }
}
