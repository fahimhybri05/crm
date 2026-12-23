import type { api, ResponseOf } from '@crm/contracts';
import type { Prisma } from '@crm/db';
import { followUpOverdue, type IsoDate } from '@crm/domain';
import { can, type Actor } from '../common/actor.js';
import { maskEmail, maskPhone, toIsoDate } from '../common/format.js';

type LeadDetail = ResponseOf<typeof api.leads.get>;
type LeadSummary = ResponseOf<typeof api.leads.list>['items'][number];

/**
 * Leads a user sees. Whoever sees every order sees every lead; others see the leads assigned to
 * them.
 */
export const scopedLeads = (actor: Actor): Prisma.LeadWhereInput =>
  actor.scope.kind === 'all'
    ? { deletedAt: null }
    : { deletedAt: null, assignedUserId: actor.userId };

const statusSelect = { id: true, code: true, name: true, stage: true, tone: true } as const;
const person = { select: { id: true, displayName: true } } as const;

export const summaryInclude = {
  status: { select: statusSelect },
  assignedUser: person,
} satisfies Prisma.LeadInclude;
type SummaryRow = Prisma.LeadGetPayload<{ include: typeof summaryInclude }>;

export const detailInclude = (actor: Actor) =>
  ({
    ...summaryInclude,
    duplicateOf: { include: { status: { select: statusSelect } } },
    duplicates: {
      where: scopedLeads(actor),
      include: { status: { select: statusSelect } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    },
    notes: { include: { createdBy: person }, orderBy: { createdAt: 'asc' } },
  }) satisfies Prisma.LeadInclude;
type DetailRow = Prisma.LeadGetPayload<{ include: ReturnType<typeof detailInclude> }>;

const name = (user: { id: string; displayName: string }) => ({
  id: user.id,
  name: user.displayName,
});

export function leadSummary(lead: SummaryRow, today: IsoDate): LeadSummary {
  const followUpOn = lead.followUpOn && toIsoDate(lead.followUpOn);
  const open = lead.status.stage === 'new' || lead.status.stage === 'working';
  return {
    id: lead.id,
    version: lead.version,
    channel: lead.channel,
    name: lead.name,
    phone: maskPhone(lead.phone) ?? '',
    email: maskEmail(lead.email),
    postalCode: lead.postalCode,
    serviceInterest: lead.serviceInterest,
    status: lead.status,
    assignedUser: lead.assignedUser && name(lead.assignedUser),
    followUpOn,
    followUpOverdue: open && followUpOverdue(followUpOn, today),
    duplicateOfId: lead.duplicateOfId,
    convertedOrderId: lead.convertedOrderId,
    purgedAt: lead.purgedAt?.toISOString() ?? null,
    createdAt: lead.createdAt.toISOString(),
  };
}

const related = (lead: {
  id: string;
  name: string;
  createdAt: Date;
  status: SummaryRow['status'];
}) => ({
  id: lead.id,
  name: lead.name,
  status: lead.status,
  createdAt: lead.createdAt.toISOString(),
});

/** Address and contact details stay masked; POST /leads/:id/reveal shows them, audited. */
export function leadDetail(lead: DetailRow, actor: Actor, today: IsoDate): LeadDetail {
  const seesDuplicateOf =
    lead.duplicateOf !== null &&
    lead.duplicateOf.deletedAt === null &&
    (actor.scope.kind === 'all' || lead.duplicateOf.assignedUserId === actor.userId);
  return {
    ...leadSummary(lead, today),
    address: lead.address && 'Hidden',
    message: lead.message,
    sourcePage: lead.sourcePage,
    referrer: lead.referrer,
    utm: {
      source: lead.utmSource,
      medium: lead.utmMedium,
      campaign: lead.utmCampaign,
      term: lead.utmTerm,
      content: lead.utmContent,
    },
    consentText: lead.consentText,
    consentAt: lead.consentAt?.toISOString() ?? null,
    convertedAt: lead.convertedAt?.toISOString() ?? null,
    duplicateOf: seesDuplicateOf && lead.duplicateOf ? related(lead.duplicateOf) : null,
    duplicates: lead.duplicates.map(related),
    notes: lead.notes.map((note) => ({
      id: note.id,
      body: note.body,
      createdAt: note.createdAt.toISOString(),
      author: name(note.createdBy),
    })),
    canManage: can(actor, 'leads.manage'),
  };
}
