import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { NotificationsService } from './notifications.service.js';

const { notifications } = api;

@Controller()
export class NotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) {}

  @Route(notifications.get)
  get(@CurrentActor() actor: Actor): Promise<ResponseOf<typeof notifications.get>> {
    return this.notificationsService.preferences(actor);
  }

  @Route(notifications.save)
  save(
    @Input() input: RequestOf<typeof notifications.save>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof notifications.save>> {
    return this.notificationsService.save(actor, input);
  }
}
