'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { z } from 'zod';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowRightLeft, Eye, Plus, ShieldX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import type { FilterChipItem } from '@/components/filter-bar';
import { Facts, Page, Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Loading, Notice, Tag } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { ApiProblem, useAction, useApi, usePaginatedApi } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounce';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { leadContactKey, type LeadContact } from './new-order';
import { PurgeRequestDialog } from './retention';

type Lead = ResponseOf<typeof api.leads.list>['items'][number];
type LeadDetail = ResponseOf<typeof api.leads.get>;

const FILTERS = ['statusId', 'stage', 'assignee', 'service', 'followUp', 'duplicates'] as const;
const STAGE_OPTIONS: Option[] = [
  ['new', 'New'],
  ['working', 'In progress'],
  ['converted', 'Converted'],
  ['closed', 'Closed'],
];
const FOLLOW_UP_OPTIONS: Option[] = [
  ['today', 'Follow up today'],
  ['overdue', 'Follow-up overdue'],
];

function useLeadReference() {
  const statuses = useApi(api.leadStatuses.list, {}, { staleTime: 5 * 60_000 });
  const assignees = useApi(api.leads.assignees, {}, { staleTime: 5 * 60_000 });
  const site = useApi(api.publicSite.site, {}, { staleTime: 5 * 60_000 });
  return {
    statuses: statuses.data?.items ?? [],
    assigneeOptions: (assignees.data?.items ?? []).map(
      (user) => [user.id, user.name] as const satisfies Option,
    ),
    serviceOptions: (site.data?.settings.leadForm.services ?? []).map(
      (service) => [service.code, service.label] as const satisfies Option,
    ),
  };
}

export function LeadsPage() {
  const router = useRouter();
  const { can, user } = useSession();
  const { values, set } = useFilters(FILTERS);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const [adding, setAdding] = useState(false);
  const reference = useLeadReference();
  const counts = useApi(api.leads.counts);

  // A value from the address that the API would refuse is left out, so a bad link shows all.
  const pick = <T extends z.ZodType>(schema: T, value: string | undefined) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? (parsed.data as z.output<T>) : undefined;
  };
  const query = {
    limit: 50,
    statusId: pick(z.uuid(), values.statusId),
    stage: pick(z.enum(['new', 'working', 'converted', 'closed']), values.stage),
    assignee: pick(z.union([z.uuid(), z.enum(['me', 'none'])]), values.assignee),
    service: pick(z.string().max(50), values.service),
    followUp: pick(z.enum(['today', 'overdue']), values.followUp),
    duplicates: pick(z.literal('true'), values.duplicates),
    q: debouncedSearch.length >= 2 ? debouncedSearch : undefined,
  };
  const filterKey = JSON.stringify(query);
  const paged = usePaginatedApi(api.leads.list, { query }, { filterKey });

  const statusOptions = useMemo<Option[]>(
    () => reference.statuses.map((status) => [status.id, status.name] as const),
    [reference.statuses],
  );
  const assigneeOptions = useMemo<Option[]>(
    () => [['me', 'Me'], ['none', 'Not assigned'], ...reference.assigneeOptions],
    [reference.assigneeOptions],
  );
  const serviceLabel = useMemo(
    () => new Map(reference.serviceOptions.map(([code, label]) => [code, label])),
    [reference.serviceOptions],
  );

  const columns = useMemo<ColumnDef<Lead>[]>(
    () => [
      {
        id: 'name',
        header: 'Name',
        accessorKey: 'name',
        meta: { hideable: false },
        cell: ({ row: { original: lead } }) => (
          <div className="min-w-40">
            <Link href={`/leads/${lead.id}`} className="font-semibold text-primary hover:underline">
              {lead.name}
            </Link>
            {lead.duplicateOfId && <p className="text-xs text-warning">Possible duplicate</p>}
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (lead) => lead.status.name,
        cell: ({ row }) => <Tag tone={row.original.status.tone}>{row.original.status.name}</Tag>,
      },
      {
        id: 'service',
        header: 'Service',
        accessorFn: (lead) => lead.serviceInterest ?? '',
        cell: ({ row }) => {
          const code = row.original.serviceInterest;
          return code ? (serviceLabel.get(code) ?? code) : '—';
        },
      },
      { id: 'phone', header: 'Phone', accessorKey: 'phone' },
      { id: 'postalCode', header: 'Postal code', accessorFn: (lead) => lead.postalCode ?? '—' },
      {
        id: 'followUp',
        header: 'Follow up',
        accessorFn: (lead) => lead.followUpOn ?? '',
        cell: ({ row: { original: lead } }) =>
          lead.followUpOn ? (
            <span className={lead.followUpOverdue ? 'font-semibold text-critical' : undefined}>
              {formatDate(lead.followUpOn)}
            </span>
          ) : (
            '—'
          ),
      },
      {
        id: 'assignee',
        header: 'Assigned to',
        accessorFn: (lead) => lead.assignedUser?.name ?? '',
        cell: ({ row }) =>
          row.original.assignedUser
            ? row.original.assignedUser.id === user.id
              ? 'Me'
              : row.original.assignedUser.name
            : '—',
      },
      {
        id: 'channel',
        header: 'From',
        accessorFn: (lead) => (lead.channel === 'website' ? 'Website' : 'Entered'),
      },
      {
        id: 'createdAt',
        header: 'Arrived',
        accessorKey: 'createdAt',
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatTime(row.original.createdAt)}</span>
        ),
      },
    ],
    [serviceLabel, user.id],
  );

  const chips: FilterChipItem[] = [
    ...FILTERS.flatMap((key) => {
      const value = values[key];
      if (!value) return [];
      const options: Record<(typeof FILTERS)[number], readonly Option[]> = {
        statusId: statusOptions,
        stage: STAGE_OPTIONS,
        assignee: assigneeOptions,
        service: reference.serviceOptions,
        followUp: FOLLOW_UP_OPTIONS,
        duplicates: [['true', 'Possible duplicates']],
      };
      const label = {
        statusId: 'Status',
        stage: 'Stage',
        assignee: 'Assigned to',
        service: 'Service',
        followUp: 'Follow up',
        duplicates: 'Show',
      }[key];
      return [
        {
          key,
          label,
          value: options[key].find(([option]) => option === value)?.[1] ?? value,
          onClear: () => set({ [key]: '' }),
        },
      ];
    }),
  ];

  return (
    <ViewportPage>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Lead counters">
        <Counter
          label="New"
          value={counts.data?.new}
          active={values.stage === 'new'}
          onClick={() => set({ stage: values.stage === 'new' ? '' : 'new', followUp: '' })}
        />
        <Counter
          label="Follow up today"
          value={counts.data?.dueToday}
          active={values.followUp === 'today'}
          onClick={() => set({ followUp: values.followUp === 'today' ? '' : 'today', stage: '' })}
        />
        <Counter
          label="Overdue"
          tone="critical"
          value={counts.data?.overdue}
          active={values.followUp === 'overdue'}
          onClick={() =>
            set({ followUp: values.followUp === 'overdue' ? '' : 'overdue', stage: '' })
          }
        />
      </div>
      <Panel flush fillHeight>
        <DataTable
          title="Leads"
          titleAs="h1"
          subtitle="People who asked to be contacted, from the website or entered by hand."
          label="Leads"
          gridId="leads"
          fillHeight
          enableQuickFilter={false}
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          getRowId={(lead) => lead.id}
          onRowClick={(lead) => router.push(`/leads/${lead.id}`)}
          enableColumnFilters={false}
          activeChips={chips}
          onClearAllFilters={() =>
            set({
              statusId: '',
              stage: '',
              assignee: '',
              service: '',
              followUp: '',
              duplicates: '',
            })
          }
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
                options={statusOptions}
                value={values.statusId ?? ''}
                onChange={(event) => set({ statusId: event.target.value })}
              />
              <SelectField
                compact
                className="w-40"
                label="Assigned to"
                empty="Anyone"
                options={assigneeOptions}
                value={values.assignee ?? ''}
                onChange={(event) => set({ assignee: event.target.value })}
              />
              <SelectField
                compact
                className="w-40"
                label="Service"
                empty="Any service"
                options={reference.serviceOptions}
                value={values.service ?? ''}
                onChange={(event) => set({ service: event.target.value })}
              />
              <SelectField
                compact
                className="w-44"
                label="Show"
                empty="All leads"
                options={[['true', 'Possible duplicates']]}
                value={values.duplicates ?? ''}
                onChange={(event) => set({ duplicates: event.target.value })}
              />
              {can('leads.manage') && (
                <Button variant="primary" onClick={() => setAdding(true)}>
                  <Plus aria-hidden />
                  Add lead
                </Button>
              )}
            </div>
          }
          empty={
            <Empty
              title="No leads match"
              description="New website leads appear here as they arrive."
            />
          }
        />
      </Panel>
      <Dialog title="Add a lead" open={adding} onClose={() => setAdding(false)}>
        <NewLead
          serviceOptions={reference.serviceOptions}
          assigneeOptions={reference.assigneeOptions}
          onDone={(id) => {
            setAdding(false);
            router.push(`/leads/${id}`);
          }}
        />
      </Dialog>
    </ViewportPage>
  );
}

function Counter({
  label,
  value,
  active,
  tone,
  onClick,
}: {
  label: string;
  value: number | undefined;
  active: boolean;
  tone?: 'critical';
  onClick: () => void;
}) {
  const alarming = tone === 'critical' && (value ?? 0) > 0;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex items-baseline gap-2 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
        active ? 'border-primary bg-primary/10' : 'bg-surface hover:bg-ground'
      }`}
    >
      <span className={`text-xl font-semibold tabular-nums ${alarming ? 'text-critical' : ''}`}>
        {value ?? '…'}
      </span>
      <span className="text-sm text-muted">{label}</span>
    </button>
  );
}

function NewLead({
  serviceOptions,
  assigneeOptions,
  onDone,
}: {
  serviceOptions: readonly Option[];
  assigneeOptions: readonly Option[];
  onDone: (id: string) => void;
}) {
  const save = useAction(api.leads.create, ['leads'], (lead) => {
    toast.success(lead.duplicateOfId ? 'Lead added. It may be a duplicate' : 'Lead added');
    onDone(lead.id);
  });
  const fieldError = (path: string) =>
    save.error instanceof ApiProblem
      ? save.error.problem.issues?.find((issue) => issue.path === path)?.message
      : undefined;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const text = (name: string) => {
          const value = String(form.get(name) ?? '').trim();
          return value === '' ? undefined : value;
        };
        save.mutate({
          request: {
            body: {
              name: text('name') ?? '',
              phone: text('phone') ?? '',
              email: text('email'),
              postalCode: text('postalCode'),
              address: text('address'),
              serviceInterest: text('serviceInterest'),
              message: text('message'),
              assignedUserId: text('assignedUserId'),
              followUpOn: text('followUpOn'),
            },
          },
        });
      }}
    >
      <TextField label="Name" name="name" required autoComplete="off" error={fieldError('name')} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Phone" name="phone" type="tel" required error={fieldError('phone')} />
        <TextField label="Email" name="email" type="email" error={fieldError('email')} />
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <TextField label="Address" name="address" error={fieldError('address')} />
        <TextField label="Postal code" name="postalCode" error={fieldError('postalCode')} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Service"
          name="serviceInterest"
          empty="Not given"
          options={serviceOptions}
        />
        <SelectField
          label="Assign to"
          name="assignedUserId"
          empty="Nobody yet"
          options={assigneeOptions}
        />
        <TextField label="Follow up on" name="followUpOn" type="date" />
      </div>
      <TextArea label="Message" name="message" />
      <ErrorNotice error={save.error} />
      <Button type="submit" variant="primary" pending={save.isPending}>
        Add lead
      </Button>
    </form>
  );
}

export function LeadPage({ id }: { id: string }) {
  const { can } = useSession();
  const { data: lead, error, refetch } = useApi(api.leads.get, { params: { id } });
  const reveal = useAction(api.leads.reveal, []);
  const reference = useLeadReference();
  const [isPurging, setPurging] = useState(false);
  if (error) {
    return (
      <Page title="Lead" back={{ href: '/leads', label: 'Leads' }}>
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  if (!lead) return <Loading />;
  const contact = reveal.data ?? lead;
  const purged = lead.purgedAt !== null;
  const canReveal = can('customers.unmask') && !reveal.data && !purged;
  const service = reference.serviceOptions.find(([code]) => code === lead.serviceInterest)?.[1];
  const converted = lead.convertedOrderId !== null;
  return (
    <Page
      title={purged ? 'Personal data removed' : lead.name}
      about={
        <span className="flex flex-wrap items-center gap-2">
          <Tag tone={lead.status.tone}>{lead.status.name}</Tag>
          <span>
            {lead.channel === 'website' ? 'From the website' : 'Entered by hand'},{' '}
            {formatTime(lead.createdAt)}
          </span>
        </span>
      }
      back={{ href: '/leads', label: 'Leads' }}
      actions={
        <>
          {can('retention.purge') && !purged && (
            <Button variant="quiet" onClick={() => setPurging(true)}>
              <ShieldX aria-hidden />
              Purge personal data
            </Button>
          )}
          {converted ? (
            <Button asChild>
              <Link href={`/orders/${lead.convertedOrderId}`}>Open the order</Link>
            </Button>
          ) : (
            lead.canManage && !purged && can('orders.create') && <ConvertButton leadId={lead.id} />
          )}
        </>
      }
    >
      {lead.purgedAt && (
        <Notice tone="neutral">
          The name, contact details, message and notes of this lead were removed on{' '}
          {formatTime(lead.purgedAt)}. Its campaign and status are kept.
        </Notice>
      )}
      {isPurging && (
        <PurgeRequestDialog
          kind="lead"
          id={lead.id}
          name={lead.name}
          onClose={() => setPurging(false)}
        />
      )}
      {lead.duplicateOf && (
        <Panel title="Possible duplicate">
          <p className="text-sm">
            The same phone or email came in earlier as{' '}
            <Link
              href={`/leads/${lead.duplicateOf.id}`}
              className="font-semibold text-primary hover:underline"
            >
              {lead.duplicateOf.name}
            </Link>{' '}
            ({lead.duplicateOf.status.name}, {formatTime(lead.duplicateOf.createdAt)}). Nothing was
            merged.
          </p>
        </Panel>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid content-start gap-4">
          <Panel
            title="Contact"
            actions={
              canReveal && (
                <Button
                  variant="quiet"
                  pending={reveal.isPending}
                  onClick={() => reveal.mutate({ request: { params: { id } } })}
                >
                  <Eye aria-hidden />
                  Show in full
                </Button>
              )
            }
          >
            <Facts
              items={[
                ['Phone', contact.phone],
                ['Email', contact.email ?? '—'],
                ['Address', contact.address ?? '—'],
                ['Postal code', lead.postalCode ?? '—'],
                ['Service', service ?? lead.serviceInterest ?? '—'],
              ]}
            />
            {canReveal && (
              <p className="mt-3 text-sm text-muted">
                The audit log records who opens the full details.
              </p>
            )}
            <ErrorNotice error={reveal.error} />
          </Panel>
          {lead.message && (
            <Panel title="Their message">
              <p className="text-sm whitespace-pre-wrap">{lead.message}</p>
            </Panel>
          )}
          <Notes lead={lead} />
        </div>
        <div className="grid content-start gap-4">
          {lead.canManage && !converted && !purged ? (
            <LeadControls key={lead.version} lead={lead} reference={reference} />
          ) : (
            <Panel title="Handling">
              <Facts
                items={[
                  ['Assigned to', lead.assignedUser?.name ?? '—'],
                  ['Follow up on', lead.followUpOn ? formatDate(lead.followUpOn) : '—'],
                  ...(lead.convertedAt
                    ? ([['Converted', formatTime(lead.convertedAt)]] as const)
                    : []),
                ]}
              />
            </Panel>
          )}
          <Panel title="Where it came from">
            <Facts
              items={[
                ['Page', lead.sourcePage ?? '—'],
                ['Referrer', lead.referrer ?? '—'],
                [
                  'Campaign',
                  [lead.utm.source, lead.utm.medium, lead.utm.campaign]
                    .filter(Boolean)
                    .join(' / ') || '—',
                ],
                ['Consent', lead.consentAt ? formatTime(lead.consentAt) : 'Entered by hand'],
              ]}
            />
            {lead.consentText && (
              <p className="mt-3 text-sm text-muted">They agreed to: {lead.consentText}</p>
            )}
          </Panel>
          {lead.duplicates.length > 0 && (
            <Panel title={`Later copies (${lead.duplicates.length})`}>
              <ul className="grid gap-1 text-sm">
                {lead.duplicates.map((copy) => (
                  <li key={copy.id}>
                    <Link href={`/leads/${copy.id}`} className="text-primary hover:underline">
                      {copy.name}
                    </Link>{' '}
                    <span className="text-muted">{formatTime(copy.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </Page>
  );
}

/**
 * Opens the order form for this lead. Users who may see contact details get them filled in: the
 * reveal is audited, and the details stay in memory only, never in the address bar.
 */
function ConvertButton({ leadId }: { leadId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const reveal = useAction(api.leads.reveal, [], (contact) => {
    queryClient.setQueryData<LeadContact>(leadContactKey(leadId), contact);
    router.push(`/orders/new?lead=${leadId}`);
  });
  return (
    <Button
      variant="primary"
      pending={reveal.isPending}
      onClick={() =>
        can('customers.unmask')
          ? reveal.mutate(
              { request: { params: { id: leadId } } },
              { onError: (error) => toast.error(error.message) },
            )
          : router.push(`/orders/new?lead=${leadId}`)
      }
    >
      <ArrowRightLeft aria-hidden />
      Convert to order
    </Button>
  );
}

function LeadControls({
  lead,
  reference,
}: {
  lead: LeadDetail;
  reference: ReturnType<typeof useLeadReference>;
}) {
  const [statusId, setStatusId] = useState(lead.status.id);
  const [assignedUserId, setAssignedUserId] = useState(lead.assignedUser?.id ?? '');
  const [followUpOn, setFollowUpOn] = useState(lead.followUpOn ?? '');
  const save = useAction(api.leads.update, ['leads'], () => toast.success('Lead saved'));
  // Converted is reached only by creating an order, so it is not offered here.
  const statusOptions = reference.statuses
    .filter(
      (status) => status.stage !== 'converted' && (status.active || status.id === lead.status.id),
    )
    .map((status) => [status.id, status.name] as const satisfies Option);
  const changed =
    statusId !== lead.status.id ||
    assignedUserId !== (lead.assignedUser?.id ?? '') ||
    followUpOn !== (lead.followUpOn ?? '');
  return (
    <Panel title="Handling">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({
            request: {
              params: { id: lead.id },
              body: {
                ...(statusId !== lead.status.id && { statusId }),
                ...(assignedUserId !== (lead.assignedUser?.id ?? '') && {
                  assignedUserId: assignedUserId || null,
                }),
                ...(followUpOn !== (lead.followUpOn ?? '') && { followUpOn: followUpOn || null }),
              },
            },
            version: lead.version,
          });
        }}
      >
        <SelectField
          label="Status"
          options={statusOptions}
          value={statusId}
          onChange={(event) => setStatusId(event.target.value)}
        />
        <SelectField
          label="Assigned to"
          empty="Nobody"
          options={reference.assigneeOptions}
          value={assignedUserId}
          onChange={(event) => setAssignedUserId(event.target.value)}
        />
        <TextField
          label="Follow up on"
          type="date"
          value={followUpOn}
          onChange={(event) => setFollowUpOn(event.target.value)}
          hint={lead.followUpOverdue ? 'This follow-up is overdue.' : undefined}
        />
        <ErrorNotice error={save.error} />
        <Button type="submit" variant="primary" disabled={!changed} pending={save.isPending}>
          Save
        </Button>
      </form>
    </Panel>
  );
}

function Notes({ lead }: { lead: LeadDetail }) {
  const [body, setBody] = useState('');
  const add = useAction(api.leads.addNote, ['leads'], () => setBody(''));
  return (
    <Panel title={`Notes (${lead.notes.length})`}>
      {lead.notes.length === 0 ? (
        <p className="text-sm text-muted">No notes yet. Record each call or message here.</p>
      ) : (
        <ol className="grid gap-3">
          {lead.notes.map((note) => (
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
      {lead.canManage && !lead.purgedAt && (
        <form
          className="mt-4 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate({ request: { params: { id: lead.id }, body: { body } } });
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
        Notes are kept: a note cannot be changed or removed, except that a purge of the lead's
        personal data blanks its text.
      </p>
    </Panel>
  );
}
