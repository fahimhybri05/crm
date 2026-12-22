import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { LeadStatus, PrismaClient } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';
import { LeadsService } from './leads.service.js';

const { leads, leadStatuses } = api;
type LeadDetail = ResponseOf<typeof leads.get>;
type StatusView = ResponseOf<typeof leadStatuses.list>['items'][number];

const statusView = (status: LeadStatus): StatusView => ({
  id: status.id,
  version: status.version,
  code: status.code,
  name: status.name,
  stage: status.stage,
  tone: status.tone,
  sortOrder: status.sortOrder,
  active: status.active,
  isDefault: status.defaultFor !== null,
});

@Controller()
export class LeadsController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  @Route(leads.list)
  list(
    @Input() { query }: RequestOf<typeof leads.list>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof leads.list>> {
    return this.leads.list(query, actor);
  }

  @Route(leads.counts)
  counts(@CurrentActor() actor: Actor): Promise<ResponseOf<typeof leads.counts>> {
    return this.leads.counts(actor);
  }

  @Route(leads.assignees)
  assignees(): Promise<ResponseOf<typeof leads.assignees>> {
    return this.leads.assignees();
  }

  @Route(leads.get)
  get(
    @Input() { params }: RequestOf<typeof leads.get>,
    @CurrentActor() actor: Actor,
  ): Promise<LeadDetail> {
    return this.leads.get(params.id, actor);
  }

  @Route(leads.create)
  create(
    @Input() { body }: RequestOf<typeof leads.create>,
    @CurrentActor() actor: Actor,
  ): Promise<LeadDetail> {
    return this.leads.create(body, actor);
  }

  @Route(leads.update)
  update(
    @Input() { params, body, version }: RequestOf<typeof leads.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<LeadDetail> {
    return this.leads.update(params.id, body, version, actor);
  }

  @Route(leads.reveal)
  reveal(
    @Input() { params }: RequestOf<typeof leads.reveal>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof leads.reveal>> {
    return this.leads.reveal(params.id, actor);
  }

  @Route(leads.addNote)
  addNote(
    @Input() { params, body }: RequestOf<typeof leads.addNote>,
    @CurrentActor() actor: Actor,
  ): Promise<LeadDetail> {
    return this.leads.addNote(params.id, body.body, actor);
  }

  @Route(leadStatuses.list)
  async listStatuses(): Promise<ResponseOf<typeof leadStatuses.list>> {
    const statuses = await this.prisma.leadStatus.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { items: statuses.map(statusView) };
  }

  @Route(leadStatuses.create)
  createStatus(
    @Input() { body }: RequestOf<typeof leadStatuses.create>,
    @CurrentActor() actor: Actor,
  ): Promise<StatusView> {
    return this.prisma.$transaction(async (tx) => {
      const sortOrder =
        body.sortOrder ??
        ((await tx.leadStatus.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 10;
      const status = await tx.leadStatus.create({
        data: { ...body, sortOrder, createdById: actor.userId },
      });
      await audit(tx, actor, 'lead_status.created', 'lead_status', status.id, {
        code: body.code,
        name: body.name,
        stage: body.stage,
      });
      return statusView(status);
    });
  }

  @Route(leadStatuses.update)
  updateStatus(
    @Input() { params, body, version }: RequestOf<typeof leadStatuses.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<StatusView> {
    return this.prisma
      .$transaction(async (tx) => {
        const status = await tx.leadStatus.findFirst({ where: { id: params.id, deletedAt: null } });
        if (!status) throw new ApiError('not_found');
        if (status.version !== version) throw new ApiError('version_conflict');
        const isDefault = status.defaultFor !== null;
        if (body.active === false && (isDefault || body.isDefault)) {
          throw new ApiError('status_is_default');
        }
        if (body.isDefault && !status.active && body.active !== true) {
          throw new ApiError(
            'status_is_default',
            'Make the status active before it becomes the default.',
          );
        }
        if (body.isDefault && !isDefault) {
          // One default per stage: the unique column needs the old one cleared first.
          await tx.leadStatus.updateMany({
            where: { defaultFor: status.stage },
            data: { defaultFor: null, version: { increment: 1 } },
          });
        }
        const { count } = await tx.leadStatus.updateMany({
          where: { id: status.id, version, deletedAt: null },
          data: {
            name: body.name,
            tone: body.tone,
            sortOrder: body.sortOrder,
            active: body.active,
            ...(body.isDefault && { defaultFor: status.stage }),
            version: { increment: 1 },
          },
        });
        if (count === 0) throw new ApiError('version_conflict');
        await audit(tx, actor, 'lead_status.updated', 'lead_status', status.id, body);
        return statusView(await tx.leadStatus.findUniqueOrThrow({ where: { id: status.id } }));
      })
      .catch((error: unknown) => {
        // Another admin set a default for the same stage at the same moment.
        throw isUniqueViolation(error) ? new ApiError('version_conflict') : error;
      });
  }
}
