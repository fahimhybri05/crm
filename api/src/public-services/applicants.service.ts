import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import { SYSTEM_USER_ID, type Prisma, type PrismaClient } from '@crm/db';
import type { ApplicantStatus } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError, isUniqueViolation } from '../common/api-error.js';
import { audit, changes } from '../common/audit.js';
import { afterId, toPage } from '../common/paging.js';
import { PRISMA } from '../common/tokens.js';

type Detail = ResponseOf<typeof api.applicants.get>;
type Summary = ResponseOf<typeof api.applicants.list>['items'][number];
type ListQuery = RequestOf<typeof api.applicants.list>['query'];
type UpdateBody = RequestOf<typeof api.applicants.update>['body'];

/** What list search matches: the name, email and phone digits, lowercased. */
export const applicantSearchText = (fields: { name: string; email: string; phone: string }) =>
  [fields.name, fields.email, fields.phone.replace(/\D/g, '')].join(' ').toLowerCase();

const NOTES_SHOWN = 200;
const person = { select: { id: true, displayName: true } } as const;
const summaryInclude = {
  assignedUser: person,
  agent: { select: { id: true, code: true, displayName: true } },
} satisfies Prisma.AgentApplicationInclude;
const detailInclude = {
  ...summaryInclude,
  // The latest notes, newest first here and shown oldest first.
  notes: {
    include: { createdBy: person },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: NOTES_SHOWN,
  },
} satisfies Prisma.AgentApplicationInclude;
type SummaryRow = Prisma.AgentApplicationGetPayload<{ include: typeof summaryInclude }>;
type DetailRow = Prisma.AgentApplicationGetPayload<{ include: typeof detailInclude }>;

const named = (user: { id: string; displayName: string }) => ({
  id: user.id,
  name: user.displayName,
});

const summary = (row: SummaryRow): Summary => ({
  id: row.id,
  version: row.version,
  name: row.name,
  phone: row.phone,
  email: row.email,
  city: row.city,
  status: row.status,
  assignedUser: row.assignedUser && named(row.assignedUser),
  agent: row.agent,
  purgedAt: row.purgedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

const detail = (row: DetailRow): Detail => ({
  ...summary(row),
  experience: row.experience,
  message: row.message,
  sourcePage: row.sourcePage,
  consentText: row.consentText,
  consentAt: row.consentAt.toISOString(),
  notes: row.notes.toReversed().map((note) => ({
    id: note.id,
    body: note.body,
    createdAt: note.createdAt.toISOString(),
    author: named(note.createdBy),
  })),
});

/** The applicant inbox: people who applied on the website to sell as agents. */
@Injectable()
export class ApplicantsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list(query: ListQuery, actor: Actor): Promise<ResponseOf<typeof api.applicants.list>> {
    const and: Prisma.AgentApplicationWhereInput[] = [{ deletedAt: null }, afterId(query.cursor)];
    if (query.status) and.push({ status: query.status });
    if (query.open !== undefined) {
      const closed: ApplicantStatus[] = ['accepted', 'declined'];
      and.push({ status: query.open ? { notIn: closed } : { in: closed } });
    }
    if (query.assignee) {
      and.push({
        assignedUserId:
          query.assignee === 'none'
            ? null
            : query.assignee === 'me'
              ? actor.userId
              : query.assignee,
      });
    }
    if (query.q) {
      const digits = query.q.replace(/\D/g, '');
      and.push({
        OR: [
          { searchText: { contains: query.q.toLowerCase() } },
          ...(digits.length >= 4 ? [{ searchText: { contains: digits } }] : []),
        ],
      });
    }
    const rows = await this.prisma.agentApplication.findMany({
      where: { AND: and },
      include: summaryInclude,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, summary);
  }

  async assignees(): Promise<ResponseOf<typeof api.applicants.assignees>> {
    const users = await this.prisma.user.findMany({
      where: this.assigneeWhere(),
      select: { id: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
    return { items: users.map(named) };
  }

  async get(id: string, tx: Prisma.TransactionClient = this.prisma): Promise<Detail> {
    const row = await tx.agentApplication.findFirst({
      where: { id, deletedAt: null },
      include: detailInclude,
    });
    if (!row) throw new ApiError('not_found');
    return detail(row);
  }

  async update(id: string, body: UpdateBody, version: number, actor: Actor): Promise<Detail> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const before = await tx.agentApplication.findFirst({ where: { id, deletedAt: null } });
        if (!before) throw new ApiError('not_found');
        if (before.version !== version) throw new ApiError('version_conflict');
        if (before.purgedAt) throw new ApiError('already_purged');
        const status = body.status ?? before.status;
        const agentId = body.agentId === undefined ? before.agentId : body.agentId;
        if (agentId && status !== 'accepted') {
          throw new ApiError('invalid_reference', 'Link an agent only to an accepted application.');
        }
        if (body.agentId) {
          const agent = await tx.agent.findFirst({
            where: { id: body.agentId, deletedAt: null },
            select: { id: true },
          });
          if (!agent) throw new ApiError('invalid_reference', 'The agent does not exist.');
          const linked = await tx.agentApplication.findFirst({
            where: { agentId: body.agentId, id: { not: id } },
            select: { id: true },
          });
          if (linked) {
            throw new ApiError('already_exists', 'That agent is linked to another application.');
          }
        }
        if (body.assignedUserId) {
          const user = await tx.user.findFirst({
            where: { AND: [this.assigneeWhere(), { id: body.assignedUserId }] },
            select: { id: true },
          });
          if (!user) {
            throw new ApiError('invalid_reference', 'That user cannot manage applications.');
          }
        }
        const { count } = await tx.agentApplication.updateMany({
          where: { id, version, deletedAt: null },
          data: { ...body, version: { increment: 1 } },
        });
        if (count === 0) throw new ApiError('version_conflict');
        await audit(tx, actor, 'applicant.updated', 'agent_application', id, changes(before, body));
        return this.get(id, tx);
      });
    } catch (error) {
      // Two edits linking one agent at the same moment: the unique index on agent_id stops one.
      if (isUniqueViolation(error)) {
        throw new ApiError('already_exists', 'That agent is linked to another application.');
      }
      throw error;
    }
  }

  async addNote(id: string, text: string, actor: Actor): Promise<Detail> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.agentApplication.findFirst({
        where: { id, deletedAt: null },
        select: { id: true, purgedAt: true },
      });
      if (!row) throw new ApiError('not_found');
      if (row.purgedAt) throw new ApiError('already_purged');
      const note = await tx.agentApplicationNote.create({
        data: { applicationId: id, body: text, createdById: actor.userId },
        select: { id: true },
      });
      await audit(tx, actor, 'applicant.note_added', 'agent_application', id, { noteId: note.id });
      return this.get(id, tx);
    });
  }

  private assigneeWhere(): Prisma.UserWhereInput {
    return {
      active: true,
      deletedAt: null,
      id: { not: SYSTEM_USER_ID },
      roles: {
        some: {
          role: { deletedAt: null, permissions: { some: { permission: 'applicants.manage' } } },
        },
      },
    };
  }
}
