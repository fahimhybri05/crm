'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { APPLICANT_STATUSES, type ApplicantStatus } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable } from '@/components/data-table';
import { Facts, Page, Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading, Notice, Tag, type Tone } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { useAction, useApi, usePaginatedApi } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounce';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { PurgeRequestDialog } from './retention';

type Applicant = ResponseOf<typeof api.applicants.list>['items'][number];
type Detail = ResponseOf<typeof api.applicants.get>;

export const APPLICANT_STATUS: Readonly<Record<ApplicantStatus, [label: string, tone: Tone]>> = {
  new: ['New', 'warning'],
  reviewing: ['Reviewing', 'neutral'],
  interview: ['Interview', 'neutral'],
  accepted: ['Accepted', 'good'],
  declined: ['Declined', 'neutral'],
};
const STATUS_OPTIONS: Option[] = APPLICANT_STATUSES.map(
  (status) => [status, APPLICANT_STATUS[status][0]] as const,
);
const SHOW_OPTIONS: Option[] = [
  ['true', 'Waiting for an answer'],
  ['false', 'Accepted or declined'],
];
const FILTERS = ['status', 'open', 'assignee'] as const;
const REFERENCE_STALE_MS = 5 * 60_000;

function useAssigneeOptions(): Option[] {
  const assignees = useApi(api.applicants.assignees, {}, { staleTime: REFERENCE_STALE_MS });
  return (assignees.data?.items ?? []).map((user) => [user.id, user.name] as const);
}

function StatusTag({ status }: { status: ApplicantStatus }) {
  const [label, tone] = APPLICANT_STATUS[status];
  return <Tag tone={tone}>{label}</Tag>;
}

export function ApplicantsPage() {
  const router = useRouter();
  const { user } = useSession();
  const { values, set } = useFilters(FILTERS);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const assigneeOptions = useAssigneeOptions();
  const pick = <T extends z.ZodType>(schema: T, value: string | undefined) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? (parsed.data as z.output<T>) : undefined;
  };
  const query = {
    limit: 50,
    status: pick(z.enum(APPLICANT_STATUSES), values.status),
    open: pick(z.enum(['true', 'false']), values.open),
    assignee: pick(z.union([z.uuid(), z.enum(['me', 'none'])]), values.assignee),
    q: debouncedSearch.length >= 2 ? debouncedSearch : undefined,
  };
  const filterKey = JSON.stringify(query);
  const paged = usePaginatedApi(api.applicants.list, { query }, { filterKey });

  const columns = useMemo<ColumnDef<Applicant>[]>(
    () => [
      {
        id: 'name',
        header: 'Name',
        accessorKey: 'name',
        meta: { hideable: false },
        cell: ({ row: { original: applicant } }) => (
          <Link
            href={`/applicants/${applicant.id}`}
            className="font-semibold text-primary hover:underline"
          >
            {applicant.name}
          </Link>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (applicant) => APPLICANT_STATUS[applicant.status][0],
        cell: ({ row }) => <StatusTag status={row.original.status} />,
      },
      { id: 'city', header: 'City', accessorFn: (applicant) => applicant.city ?? '—' },
      { id: 'phone', header: 'Phone', accessorKey: 'phone' },
      { id: 'email', header: 'Email', accessorKey: 'email' },
      {
        id: 'assignee',
        header: 'Assigned to',
        accessorFn: (applicant) => applicant.assignedUser?.name ?? '',
        cell: ({ row }) =>
          row.original.assignedUser
            ? row.original.assignedUser.id === user.id
              ? 'Me'
              : row.original.assignedUser.name
            : '—',
      },
      {
        id: 'agent',
        header: 'Agent',
        accessorFn: (applicant) => applicant.agent?.code ?? '',
        cell: ({ row }) => row.original.agent?.code ?? '—',
      },
      {
        id: 'createdAt',
        header: 'Applied',
        accessorKey: 'createdAt',
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatTime(row.original.createdAt)}</span>
        ),
      },
    ],
    [user.id],
  );

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Applicants"
          titleAs="h1"
          subtitle="People who applied on the website to sell as agents."
          label="Applicants"
          gridId="applicants"
          fillHeight
          enableQuickFilter={false}
          enableColumnFilters={false}
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          getRowId={(applicant) => applicant.id}
          onRowClick={(applicant) => router.push(`/applicants/${applicant.id}`)}
          toolbarExtra={
            <div className="flex flex-wrap items-center gap-2">
              <TextField
                compact
                className="w-52"
                label="Search"
                type="search"
                placeholder="Name, phone or email"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <SelectField
                compact
                className="w-40"
                label="Status"
                empty="Any status"
                options={STATUS_OPTIONS}
                value={values.status ?? ''}
                onChange={(event) => set({ status: event.target.value })}
              />
              <SelectField
                compact
                className="w-48"
                label="Show"
                empty="All applications"
                options={SHOW_OPTIONS}
                value={values.open ?? ''}
                onChange={(event) => set({ open: event.target.value })}
              />
              <SelectField
                compact
                className="w-40"
                label="Assigned to"
                empty="Anyone"
                options={[['me', 'Me'], ['none', 'Not assigned'], ...assigneeOptions]}
                value={values.assignee ?? ''}
                onChange={(event) => set({ assignee: event.target.value })}
              />
            </div>
          }
          empty={
            <Empty
              title="No applications here"
              description="Turn on the Become an agent page in Website settings to take applications."
            />
          }
        />
      </Panel>
    </ViewportPage>
  );
}

export function ApplicantPage({ id }: { id: string }) {
  const { can } = useSession();
  const { data: applicant, error, refetch } = useApi(api.applicants.get, { params: { id } });
  const [isPurging, setPurging] = useState(false);
  if (error && !applicant) {
    return (
      <Page title="Applicant" back={{ href: '/applicants', label: 'Applicants' }}>
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  if (!applicant) return <Loading />;
  const mayManage = can('applicants.manage');
  const purged = applicant.purgedAt !== null;
  return (
    <Page
      title={purged ? 'Personal data removed' : applicant.name}
      back={{ href: '/applicants', label: 'Applicants' }}
      actions={
        can('retention.purge') &&
        !purged && (
          <Button variant="quiet" onClick={() => setPurging(true)}>
            Purge personal data
          </Button>
        )
      }
      about={
        <span className="flex flex-wrap items-center gap-2">
          <StatusTag status={applicant.status} />
          <span>Applied {formatTime(applicant.createdAt)}</span>
        </span>
      }
    >
      {applicant.purgedAt && (
        <Notice tone="neutral">
          The name, contact details, answers and notes of this application were removed on{' '}
          {formatTime(applicant.purgedAt)}.
        </Notice>
      )}
      {isPurging && (
        <PurgeRequestDialog
          kind="applicant"
          id={applicant.id}
          name={applicant.name}
          onClose={() => setPurging(false)}
        />
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid content-start gap-4">
          <Panel title="Contact">
            <Facts
              items={[
                ['Phone', applicant.phone],
                ['Email', applicant.email],
                ['City', applicant.city ?? '—'],
              ]}
            />
          </Panel>
          {(applicant.experience || applicant.message) && (
            <Panel title="In their words">
              <div className="grid gap-3 text-sm">
                {applicant.experience && (
                  <div>
                    <h3 className="font-semibold">Sales experience</h3>
                    <p className="whitespace-pre-wrap">{applicant.experience}</p>
                  </div>
                )}
                {applicant.message && (
                  <div>
                    <h3 className="font-semibold">Message</h3>
                    <p className="whitespace-pre-wrap">{applicant.message}</p>
                  </div>
                )}
              </div>
            </Panel>
          )}
          <Notes applicant={applicant} mayManage={mayManage} />
        </div>
        <div className="grid content-start gap-4">
          {mayManage ? (
            <Handling key={applicant.version} applicant={applicant} />
          ) : (
            <Panel title="Handling">
              <Facts
                items={[
                  ['Assigned to', applicant.assignedUser?.name ?? '—'],
                  ['Agent', applicant.agent?.code ?? '—'],
                ]}
              />
            </Panel>
          )}
          <Panel title="Consent">
            <p className="text-sm">{applicant.consentText}</p>
            <p className="mt-2 text-xs text-muted">
              Agreed {formatTime(applicant.consentAt)}
              {applicant.sourcePage && ` on ${applicant.sourcePage}`}
            </p>
          </Panel>
        </div>
      </div>
    </Page>
  );
}

function Handling({ applicant }: { applicant: Detail }) {
  const [status, setStatus] = useState<ApplicantStatus>(applicant.status);
  const [assignedUserId, setAssignedUserId] = useState(applicant.assignedUser?.id ?? '');
  const [agentId, setAgentId] = useState(applicant.agent?.id ?? '');
  const assigneeOptions = useAssigneeOptions();
  const agents = useApi(api.reference.agents, {}, { staleTime: REFERENCE_STALE_MS });
  const agentOptions = (agents.data?.items ?? []).map(
    (agent) => [agent.id, `${agent.code}, ${agent.displayName}`] as const satisfies Option,
  );
  const save = useAction(api.applicants.update, ['applicants'], () =>
    toast.success('Application saved'),
  );
  const changed =
    status !== applicant.status ||
    assignedUserId !== (applicant.assignedUser?.id ?? '') ||
    agentId !== (applicant.agent?.id ?? '');
  return (
    <Panel title="Handling">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({
            request: {
              params: { id: applicant.id },
              body: {
                ...(status !== applicant.status && { status }),
                ...(assignedUserId !== (applicant.assignedUser?.id ?? '') && {
                  assignedUserId: assignedUserId || null,
                }),
                ...(agentId !== (applicant.agent?.id ?? '') && { agentId: agentId || null }),
              },
            },
            version: applicant.version,
          });
        }}
      >
        <SelectField
          label="Status"
          options={STATUS_OPTIONS}
          value={status}
          onChange={(event) => {
            const next = event.target.value as ApplicantStatus;
            setStatus(next);
            // Only an accepted application keeps a linked agent.
            if (next !== 'accepted') setAgentId('');
          }}
        />
        <SelectField
          label="Assigned to"
          empty="Nobody"
          options={assigneeOptions}
          value={assignedUserId}
          onChange={(event) => setAssignedUserId(event.target.value)}
        />
        <SelectField
          label="Agent"
          empty="Not linked"
          options={agentOptions}
          value={agentId}
          disabled={status !== 'accepted'}
          onChange={(event) => setAgentId(event.target.value)}
          hint={
            status === 'accepted'
              ? 'Add the agent on the Agents and sources page first, then link it here.'
              : 'An agent can be linked once the application is accepted. Saving another status unlinks it.'
          }
        />
        <ErrorNotice error={save.error} />
        <Button type="submit" variant="primary" disabled={!changed} pending={save.isPending}>
          Save
        </Button>
      </form>
    </Panel>
  );
}

function Notes({ applicant, mayManage }: { applicant: Detail; mayManage: boolean }) {
  const [body, setBody] = useState('');
  const add = useAction(api.applicants.addNote, ['applicants'], () => setBody(''));
  return (
    <Panel title={`Notes (${applicant.notes.length})`}>
      {applicant.notes.length === 0 ? (
        <p className="text-sm text-muted">No notes yet. Record each call or interview here.</p>
      ) : (
        <ol className="grid gap-3">
          {applicant.notes.map((note) => (
            <li key={note.id} className="border-l-2 border-primary/30 pl-3">
              <p className="text-sm whitespace-pre-wrap">
                {note.body || <span className="text-muted italic">Removed by a purge</span>}
              </p>
              <p className="text-xs text-muted">
                {note.author.name}, {formatTime(note.createdAt)}
              </p>
            </li>
          ))}
        </ol>
      )}
      {mayManage && !applicant.purgedAt && (
        <form
          className="mt-4 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate({ request: { params: { id: applicant.id }, body: { body } } });
          }}
        >
          <TextArea
            label="Add a note"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            required
          />
          <ErrorNotice error={add.error} />
          <Button type="submit" pending={add.isPending} disabled={body.trim() === ''}>
            Add note
          </Button>
        </form>
      )}
      <p className="mt-3 text-xs text-muted">
        Notes are kept: a note cannot be changed or removed, except that a purge of the applicant's
        personal data blanks its text.
      </p>
    </Panel>
  );
}
