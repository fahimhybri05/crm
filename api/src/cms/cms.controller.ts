import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { CmsService } from './cms.service.js';

const { cmsPages, publicPages } = api;

@Controller()
export class CmsController {
  constructor(@Inject(CmsService) private readonly cms: CmsService) {}

  @Route(cmsPages.list)
  list(): Promise<ResponseOf<typeof cmsPages.list>> {
    return this.cms.list();
  }

  @Route(cmsPages.get)
  get(
    @Input() { params }: RequestOf<typeof cmsPages.get>,
  ): Promise<ResponseOf<typeof cmsPages.get>> {
    return this.cms.get(params.id);
  }

  @Route(cmsPages.create)
  create(
    @Input() { body }: RequestOf<typeof cmsPages.create>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof cmsPages.create>> {
    return this.cms.create(body, actor);
  }

  @Route(cmsPages.save)
  save(
    @Input() { params, body, version }: RequestOf<typeof cmsPages.save> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof cmsPages.save>> {
    return this.cms.save(params.id, body, version, actor);
  }

  @Route(cmsPages.revisions)
  revisions(
    @Input() { params, query }: RequestOf<typeof cmsPages.revisions>,
  ): Promise<ResponseOf<typeof cmsPages.revisions>> {
    return this.cms.revisions(params.id, query);
  }

  @Route(cmsPages.revision)
  revision(
    @Input() { params }: RequestOf<typeof cmsPages.revision>,
  ): Promise<ResponseOf<typeof cmsPages.revision>> {
    return this.cms.revision(params.id, params.version);
  }

  @Route(cmsPages.addStarter)
  addStarter(@CurrentActor() actor: Actor): Promise<ResponseOf<typeof cmsPages.addStarter>> {
    return this.cms.addStarter(actor);
  }

  @Route(publicPages.get)
  page(
    @Input() { params }: RequestOf<typeof publicPages.get>,
  ): Promise<ResponseOf<typeof publicPages.get>> {
    return this.cms.publicPage(params.slug);
  }
}
