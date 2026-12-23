import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import { SYSTEM_USER_ID, type Prisma, type PrismaClient } from '@crm/db';
import {
  checkLeadStatusChange,
  duplicateWindowStart,
  normalizeEmail,
  normalizePhone,
  normalizePostalCode,
  type LeadChannel,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { can, type Actor } from '../common/actor.js';
import { afterId, toPage } from '../common/paging.js';
import { ApiError, invalid } from '../common/api-error.js';
import { audit, changes } from '../common/audit.js';
import { addDays, businessDayStart, businessToday, toDate } from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { enqueue, OUTBOX_TOPICS } from '../outbox/outbox.js';
import {
  detailInclude,
  leadDetail,
  leadSummary,
  scopedLeads,
  summaryInclude,
} from './lead-view.js';

type LeadDetail = ResponseOf<typeof api.leads.get>;
type CreateBody = RequestOf<typeof api.leads.create>['body'];
type UpdateBody = RequestOf<typeof api.leads.update>['body'];
type Filters = RequestOf<typeof api.leads.list>['query'];

/** A lead after its fields were checked and written the way they are stored. */
export interface LeadFields {
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  postalCode: string | null;
  serviceInterest: string | null;
  message: string | null;
}

export interface LeadOrigin {
  channel: LeadChannel;
  sourcePage?: string | null;
  referrer?: string | null;
  utm?: {
    source?: string | null;
    medium?: string | null;
    campaign?: string | null;
    term?: string | null;
    content?: string | null;
  } | null;
  consentText?: string | null;
}

/** What list search matches: the name, email and phone digits, lowercased. */
const searchText = (lead: { name: string; email: string | null; phone: string }): string =>
  [lead.name, lead.email ?? '', lead.phone.replace(/\D/g, '')].join(' ').toLowerCase();

/** A lead's own fields that hold personal data: the audit log records only that they changed. */
const LEAD_PERSONAL_FIELDS = ['name', 'postalCode', 'searchText'] as const;

const blankToNull = (value: string | null | undefined): string | null =>
  value === undefined || value === null || value.trim() === '' ? null : value.trim();

/** Checks and writes the contact fields as stored. Errors point at the form field. */
export function leadContact(input: {
  phone?: string;
  email?: string | null;
  postalCode?: string | null;
}): { phone?: string; email?: string | null; postalCode?: string | null } {
  const out: { phone?: string; email?: string | null; postalCode?: string | null } = {};
  if (input.phone !== undefined) {
    const phone = normalizePhone(input.phone);
    if (!phone.ok) throw invalid('phone', 'Enter a phone number with its area code');
    out.phone = phone.value;
  }
  if (input.email !== undefined) {
    const email = blankToNull(input.email);
    out.email = email && normalizeEmail(email);
  }
  if (input.postalCode !== undefined) {
    const raw = blankToNull(input.postalCode);
    if (raw) {
      const postal = normalizePostalCode(raw);
      if (!postal.ok) throw invalid('postalCode', 'Use a Canadian postal code, such as V6B 1A1');
      out.postalCode = postal.value;
    } else {
      out.postalCode = null;
    }
  }
  return out;
}

@Injectable()
export class LeadsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  private today(): string {
    return businessToday(this.config.businessTimeZone);
  }

  /**
   * Saves a lead in the caller's transaction: default "new" status, duplicate flag, audit entry
   * and the new-lead email in the outbox.
   */
  async insert(
    tx: Prisma.TransactionClient,
    fields: LeadFields,
    origin: LeadOrigin,
    actor: Actor,
    extra: { assignedUserId?: string | null; followUpOn?: string | null } = {},
  ): Promise<string> {
    const status = await tx.leadStatus.findFirst({
      where: { defaultFor: 'new', deletedAt: null },
      select: { id: true },
    });
    if (!status) throw new Error('No lead status is the default of the "new" stage');
    const { policy } = await this.policies.current(tx);
    const since = duplicateWindowStart(new Date(), policy.config.leads.duplicateWindowDays);
    const earlier = since
      ? await tx.lead.findFirst({
          where: {
            deletedAt: null,
            createdAt: { gte: since },
            OR: [{ phone: fields.phone }, ...(fields.email ? [{ email: fields.email }] : [])],
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true, duplicateOfId: true },
        })
      : null;
    const utm = origin.utm ?? {};
    const { id } = await tx.lead.create({
      data: {
        ...fields,
        searchText: searchText(fields),
        channel: origin.channel,
        sourcePage: blankToNull(origin.sourcePage),
        referrer: blankToNull(origin.referrer),
        utmSource: blankToNull(utm.source),
        utmMedium: blankToNull(utm.medium),
        utmCampaign: blankToNull(utm.campaign),
        utmTerm: blankToNull(utm.term),
        utmContent: blankToNull(utm.content),
        consentText: origin.consentText ?? null,
        consentAt: origin.consentText ? new Date() : null,
        statusId: status.id,
        assignedUserId: extra.assignedUserId ?? null,
        followUpOn: extra.followUpOn ? toDate(extra.followUpOn) : null,
        // Points at the first lead of the chain, so every copy links to the same original.
        duplicateOfId: earlier ? (earlier.duplicateOfId ?? earlier.id) : null,
        createdById: actor.userId,
      },
      select: { id: true },
    });
    await audit(tx, actor, 'lead.created', 'lead', id, {
      channel: origin.channel,
      policyVersion: policy.version,
      ...(earlier && { duplicateOf: earlier.duplicateOfId ?? earlier.id }),
    });
    await enqueue(tx, OUTBOX_TOPICS.leadCreated, { leadId: id });
    await notifyAssignee(tx, id, extra.assignedUserId ?? null, actor);
    return id;
  }

  async create(body: CreateBody, actor: Actor): Promise<LeadDetail> {
    const contact = leadContact(body);
    // A user who sees only their own leads could not open one assigned elsewhere, so the lead
    // is theirs; saving it and then answering 404 would invite a retry and a duplicate.
    const assignedUserId =
      actor.scope.kind === 'all' ? body.assignedUserId : (body.assignedUserId ?? actor.userId);
    if (actor.scope.kind !== 'all' && assignedUserId !== actor.userId) {
      throw invalid('assignedUserId', 'You can assign a new lead only to yourself');
    }
    const id = await this.prisma.$transaction(async (tx) => {
      if (assignedUserId) await this.checkAssignee(tx, assignedUserId);
      return this.insert(
        tx,
        {
          name: body.name,
          phone: contact.phone ?? '',
          email: contact.email ?? null,
          address: blankToNull(body.address),
          postalCode: contact.postalCode ?? null,
          serviceInterest: blankToNull(body.serviceInterest),
          message: blankToNull(body.message),
        },
        { channel: 'manual' },
        actor,
        { assignedUserId, followUpOn: body.followUpOn },
      );
    });
    return this.get(id, actor);
  }

  async list(query: Filters, actor: Actor): Promise<ResponseOf<typeof api.leads.list>> {
    const today = this.today();
    const rows = await this.prisma.lead.findMany({
      where: {
        AND: [scopedLeads(actor), this.filterWhere(query, actor, today), afterId(query.cursor)],
      },
      include: summaryInclude,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, (row) => leadSummary(row, today));
  }

  async counts(actor: Actor): Promise<ResponseOf<typeof api.leads.counts>> {
    const today = toDate(this.today());
    const open = { status: { stage: { in: ['new', 'working'] as ('new' | 'working')[] } } };
    const scope = scopedLeads(actor);
    const [fresh, dueToday, overdue] = await Promise.all([
      this.prisma.lead.count({ where: { AND: [scope, { status: { stage: 'new' } }] } }),
      this.prisma.lead.count({ where: { AND: [scope, open, { followUpOn: today }] } }),
      this.prisma.lead.count({ where: { AND: [scope, open, { followUpOn: { lt: today } }] } }),
    ]);
    return { new: fresh, dueToday, overdue };
  }

  async assignees(): Promise<ResponseOf<typeof api.leads.assignees>> {
    const users = await this.prisma.user.findMany({
      where: this.assigneeWhere(),
      select: { id: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
    return { items: users.map((user) => ({ id: user.id, name: user.displayName })) };
  }

  async get(
    id: string,
    actor: Actor,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<LeadDetail> {
    const lead = await tx.lead.findFirst({
      where: { AND: [scopedLeads(actor), { id }] },
      include: detailInclude(actor),
    });
    if (!lead) throw new ApiError('not_found');
    return leadDetail(lead, actor, this.today());
  }

  async update(id: string, body: UpdateBody, version: number, actor: Actor): Promise<LeadDetail> {
    const contact = leadContact(body);
    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { AND: [scopedLeads(actor), { id }] },
        include: { status: true },
      });
      if (!lead) throw new ApiError('not_found');
      if (lead.version !== version) throw new ApiError('version_conflict');
      // Its personal data was removed on purpose; an edit or note must not bring any back.
      if (lead.purgedAt) throw new ApiError('already_purged');
      if (body.statusId && body.statusId !== lead.statusId) {
        const status = await tx.leadStatus.findFirst({
          where: { id: body.statusId, active: true, deletedAt: null },
        });
        if (!status)
          throw new ApiError('invalid_reference', 'The status does not exist or is inactive.');
        const checked = checkLeadStatusChange(lead.status.stage, status.stage);
        if (!checked.ok && checked.error === 'lead_converted') throw new ApiError('lead_converted');
        if (!checked.ok) {
          throw new ApiError(
            'transition_not_allowed',
            'A lead becomes converted when an order is created from it.',
          );
        }
      }
      if (body.assignedUserId) await this.checkAssignee(tx, body.assignedUserId);
      const data = {
        name: body.name,
        address: body.address === undefined ? undefined : blankToNull(body.address),
        serviceInterest:
          body.serviceInterest === undefined ? undefined : blankToNull(body.serviceInterest),
        ...contact,
        statusId: body.statusId,
        assignedUserId: body.assignedUserId,
        followUpOn:
          body.followUpOn === undefined ? undefined : body.followUpOn && toDate(body.followUpOn),
      };
      const after = {
        name: data.name ?? lead.name,
        email: data.email === undefined ? lead.email : data.email,
        phone: data.phone ?? lead.phone,
      };
      const { count } = await tx.lead.updateMany({
        where: { id, version, deletedAt: null },
        data: { ...data, searchText: searchText(after), version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await audit(tx, actor, 'lead.updated', 'lead', id, changes(lead, data, LEAD_PERSONAL_FIELDS));
      if (body.assignedUserId && body.assignedUserId !== lead.assignedUserId) {
        await notifyAssignee(tx, id, body.assignedUserId, actor);
      }
      return this.get(id, actor, tx);
    });
  }

  async addNote(id: string, body: string, actor: Actor): Promise<LeadDetail> {
    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { AND: [scopedLeads(actor), { id }] },
        select: { id: true, purgedAt: true },
      });
      if (!lead) throw new ApiError('not_found');
      if (lead.purgedAt) throw new ApiError('already_purged');
      const note = await tx.leadNote.create({
        data: { leadId: id, body, createdById: actor.userId },
        select: { id: true },
      });
      await audit(tx, actor, 'lead.note_added', 'lead', id, { noteId: note.id });
      return this.get(id, actor, tx);
    });
  }

  async reveal(id: string, actor: Actor): Promise<ResponseOf<typeof api.leads.reveal>> {
    if (!can(actor, 'leads.view')) {
      throw new ApiError('forbidden', 'This needs the permission "leads.view".');
    }
    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { AND: [scopedLeads(actor), { id }] },
        select: { id: true, phone: true, email: true, address: true },
      });
      if (!lead) throw new ApiError('not_found');
      await audit(tx, actor, 'lead.revealed', 'lead', lead.id);
      return { phone: lead.phone, email: lead.email, address: lead.address };
    });
  }

  /**
   * Marks a lead converted to a new order, in the order's transaction. The lead must be visible to
   * the user and not converted before.
   */
  async convert(
    tx: Prisma.TransactionClient,
    leadId: string,
    orderId: string,
    actor: Actor,
  ): Promise<void> {
    if (!can(actor, 'leads.manage')) {
      throw new ApiError('forbidden', 'Converting a lead needs the permission "leads.manage".');
    }
    const status = await tx.leadStatus.findFirst({
      where: { defaultFor: 'converted', deletedAt: null },
      select: { id: true },
    });
    if (!status) throw new Error('No lead status is the default of the "converted" stage');
    const purged = await tx.lead.count({ where: { id: leadId, purgedAt: { not: null } } });
    if (purged > 0) throw new ApiError('already_purged');
    const { count } = await tx.lead.updateMany({
      where: { AND: [scopedLeads(actor), { id: leadId, convertedOrderId: null }] },
      data: {
        statusId: status.id,
        convertedOrderId: orderId,
        convertedAt: new Date(),
        followUpOn: null,
        version: { increment: 1 },
      },
    });
    if (count === 0) {
      throw invalid('leadId', 'The lead does not exist or was converted to another order');
    }
    await audit(tx, actor, 'lead.converted', 'lead', leadId, { orderId });
  }

  /**
   * The order made from a lead was deleted: the lead goes back to the default "working" status,
   * unlinked, so it can be converted again. Runs in the deletion's transaction.
   */
  async reopenForDeletedOrder(
    tx: Prisma.TransactionClient,
    orderId: string,
    actor: Actor,
  ): Promise<void> {
    const lead = await tx.lead.findFirst({
      where: { convertedOrderId: orderId, deletedAt: null },
      select: { id: true },
    });
    if (!lead) return;
    const status = await tx.leadStatus.findFirst({
      where: { defaultFor: 'working', deletedAt: null },
      select: { id: true },
    });
    if (!status) throw new Error('No lead status is the default of the "working" stage');
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        statusId: status.id,
        convertedOrderId: null,
        convertedAt: null,
        version: { increment: 1 },
      },
    });
    await audit(tx, actor, 'lead.reopened', 'lead', lead.id, { deletedOrderId: orderId });
  }

  private assigneeWhere(): Prisma.UserWhereInput {
    return {
      active: true,
      deletedAt: null,
      id: { not: SYSTEM_USER_ID },
      roles: {
        some: { role: { deletedAt: null, permissions: { some: { permission: 'leads.manage' } } } },
      },
      // A user whose own setting turns the inbox off cannot take leads. Spelled out, because a
      // NOT over a null setting would leave the user out in SQL.
      OR: [
        { access: { is: null } },
        {
          access: {
            is: {
              OR: [{ canViewLeads: null }, { canViewLeads: true }, { deletedAt: { not: null } }],
            },
          },
        },
      ],
    };
  }

  private async checkAssignee(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const user = await tx.user.findFirst({
      where: { AND: [this.assigneeWhere(), { id: userId }] },
      select: { id: true },
    });
    if (!user) throw invalid('assignedUserId', 'The user cannot take leads');
  }

  private filterWhere(query: Filters, actor: Actor, today: string): Prisma.LeadWhereInput {
    const zone = this.config.businessTimeZone;
    const and: Prisma.LeadWhereInput[] = [];
    if (query.statusId) and.push({ statusId: query.statusId });
    if (query.stage) and.push({ status: { stage: query.stage } });
    if (query.assignee === 'me') and.push({ assignedUserId: actor.userId });
    else if (query.assignee === 'none') and.push({ assignedUserId: null });
    else if (query.assignee) and.push({ assignedUserId: query.assignee });
    if (query.service) and.push({ serviceInterest: query.service });
    if (query.createdFrom)
      and.push({ createdAt: { gte: businessDayStart(query.createdFrom, zone) } });
    if (query.createdTo) {
      and.push({ createdAt: { lt: businessDayStart(addDays(query.createdTo, 1), zone) } });
    }
    if (query.followUp) {
      and.push({
        status: { stage: { in: ['new', 'working'] } },
        followUpOn: query.followUp === 'today' ? toDate(today) : { lt: toDate(today) },
      });
    }
    if (query.duplicates) and.push({ duplicateOfId: { not: null } });
    if (query.q) {
      // Phone and email are masked for this user, so searching them would reveal them unaudited.
      if (!can(actor, 'customers.unmask') && /[\d@]/.test(query.q)) {
        throw invalid('q', 'Search leads by name. Phone and email are hidden from you.');
      }
      // A token could test numbers one by one without the audit a reveal writes.
      if (actor.apiTokenId && /[\d@]/.test(query.q)) {
        throw invalid('q', 'API tokens search leads by name only.');
      }
      const digits = query.q.replace(/\D/g, '');
      and.push({
        OR: [
          { searchText: { contains: query.q.toLowerCase() } },
          ...(digits.length >= 4 ? [{ searchText: { contains: digits } }] : []),
        ],
      });
    }
    return { AND: and };
  }
}

/** Tells a user that someone else gave them a lead. Taking a lead yourself sends nothing. */
async function notifyAssignee(
  tx: Prisma.TransactionClient,
  leadId: string,
  userId: string | null,
  actor: Actor,
): Promise<void> {
  if (!userId || userId === actor.userId) return;
  await enqueue(tx, OUTBOX_TOPICS.leadAssigned, { leadId, userId });
}
