import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ClientIp, CurrentActor, Input, Route } from '../common/route.js';
import { ApplicantsService } from './applicants.service.js';
import { PublicServicesService } from './public-services.service.js';

const { publicServices, applicants } = api;
type Detail = ResponseOf<typeof applicants.get>;

@Controller()
export class PublicServicesController {
  constructor(
    @Inject(PublicServicesService) private readonly publicForms: PublicServicesService,
    @Inject(ApplicantsService) private readonly inbox: ApplicantsService,
  ) {}

  @Route(publicServices.lookupStatus)
  lookupStatus(
    @Input() { body }: RequestOf<typeof publicServices.lookupStatus>,
    @ClientIp() ip: string,
  ): Promise<ResponseOf<typeof publicServices.lookupStatus>> {
    return this.publicForms.lookupStatus(body, ip);
  }

  @Route(publicServices.apply)
  apply(
    @Input() { body }: RequestOf<typeof publicServices.apply>,
    @ClientIp() ip: string,
  ): Promise<ResponseOf<typeof publicServices.apply>> {
    return this.publicForms.apply(body, ip);
  }

  @Route(applicants.list)
  list(
    @Input() { query }: RequestOf<typeof applicants.list>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof applicants.list>> {
    return this.inbox.list(query, actor);
  }

  @Route(applicants.assignees)
  assignees(): Promise<ResponseOf<typeof applicants.assignees>> {
    return this.inbox.assignees();
  }

  @Route(applicants.get)
  get(@Input() { params }: RequestOf<typeof applicants.get>): Promise<Detail> {
    return this.inbox.get(params.id);
  }

  @Route(applicants.update)
  update(
    @Input() { params, body, version }: RequestOf<typeof applicants.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<Detail> {
    return this.inbox.update(params.id, body, version, actor);
  }

  @Route(applicants.addNote)
  addNote(
    @Input() { params, body }: RequestOf<typeof applicants.addNote>,
    @CurrentActor() actor: Actor,
  ): Promise<Detail> {
    return this.inbox.addNote(params.id, body.body, actor);
  }
}
