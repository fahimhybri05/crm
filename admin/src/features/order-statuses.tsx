'use client';

import { api, type ClientRequestOf } from '@crm/contracts';
import { SERVICE_STATUSES, stagesAllow, STATUS_TONES, type ServiceStatus } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Empty, Tag, type Tone } from '@/components/ui/feedback';
import { CheckField, SelectField, TextField, type Option } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import type { OrderStatusItem } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { RecordDialog } from './record-dialog';

type NewStatus = NonNullable<ClientRequestOf<typeof api.orderStatuses.create>['body']>;
type Step = OrderStatusItem['next'][number];

/** What each stage means, in the words the team uses. The stage decides commission and checks. */
const STAGES: Readonly<Record<ServiceStatus, string>> = {
  draft: 'Draft: not booked yet',
  booked: 'Booked: sold, install not scheduled',
  scheduled: 'Scheduled: waiting for the install',
  installed: 'Installed: earns commission',
  cancelled: 'Cancelled: ended before the install',
  disconnected: 'Disconnected: ended after the install',
};
const STAGE_OPTIONS: Option[] = SERVICE_STATUSES.map((stage) => [stage, STAGES[stage]] as const);
const TONE_LABELS: Readonly<Record<Tone, string>> = {
  neutral: 'Grey',
  good: 'Green',
  warning: 'Amber',
  critical: 'Red',
};
const TONE_OPTIONS: Option[] = STATUS_TONES.map((tone) => [tone, TONE_LABELS[tone]] as const);

type StepChoice = 'none' | 'allowed' | 'override';
/** Orders show status names and their next steps, so they refresh after a change here. */
const ORDER_QUERIES = ['orders', 'customers', 'reports'] as const;

export function OrderStatusesPage() {
  const { can } = useSession();
  const canManage = can('reference.manage');
  const query = useApi(api.orderStatuses.list);
  const statuses = useMemo(() => query.data?.items ?? [], [query.data]);

  const columns = useMemo<ColumnDef<OrderStatusItem>[]>(() => {
    const nameOf = (id: string) => statuses.find((status) => status.id === id)?.name ?? '';
    return [
      {
        id: 'name',
        header: 'Status',
        accessorFn: (status) => `${status.name} ${status.code}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original: status } }) => (
          <div className="flex items-center gap-2">
            <Tag tone={status.tone}>{status.name}</Tag>
            {status.isDefault && <span className="text-xs text-muted">Default</span>}
          </div>
        ),
      },
      {
        id: 'stage',
        header: 'Means',
        accessorFn: (status) => STAGES[status.stage],
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: SERVICE_STATUSES.map((stage) => [STAGES[stage], STAGES[stage]] as const),
        },
        cell: ({ row }) => <span className="whitespace-nowrap">{STAGES[row.original.stage]}</span>,
      },
      {
        id: 'next',
        header: 'Can move to',
        accessorFn: (status) => status.next.map((step) => nameOf(step.statusId)).join(', '),
        meta: { filterVariant: 'text' },
        cell: ({ row }) =>
          row.original.next.length === 0 ? (
            <span className="text-muted">Nowhere: final</span>
          ) : (
            <span className="flex flex-wrap gap-x-3 gap-y-1">
              {row.original.next.map((step) => (
                <span key={step.statusId} className="whitespace-nowrap">
                  {nameOf(step.statusId)}
                  {step.needsOverride && <span className="text-muted"> (override)</span>}
                </span>
              ))}
            </span>
          ),
      },
      {
        id: 'active',
        header: 'State',
        accessorFn: (status) => (status.active ? 'Active' : 'Hidden'),
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: [
            ['Active', 'Active'],
            ['Hidden', 'Hidden'],
          ],
        },
        cell: ({ row }) =>
          row.original.active ? <Tag tone="good">Active</Tag> : <Tag>Hidden</Tag>,
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original: status } }) => (
                <div className="flex justify-end">
                  <StepsDialog status={status} statuses={statuses} />
                  <EditDialog status={status} />
                </div>
              ),
            } satisfies ColumnDef<OrderStatusItem>,
          ]
        : []),
    ];
  }, [canManage, statuses]);

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Order statuses"
          titleAs="h1"
          subtitle="Names and steps are yours to set. What a status means for commission comes from its stage."
          label="Order statuses"
          gridId="order-statuses"
          fillHeight
          query={query}
          columns={columns}
          toolbarExtra={canManage && <CreateDialog />}
          empty={<Empty title="No statuses yet" />}
        />
      </Panel>
    </ViewportPage>
  );
}

function CreateDialog() {
  return (
    <RecordDialog
      endpoint={api.orderStatuses.create}
      refresh={ORDER_QUERIES}
      variant="primary"
      className="h-8 px-2.5 text-xs"
      button="Add status"
      title="Add an order status"
      done="Status added"
      save="Add status"
      toRequest={(read) => ({
        body: {
          name: read('name') ?? '',
          code: read('code') ?? '',
          stage: read('stage') as NewStatus['stage'],
          tone: read('tone') as NewStatus['tone'],
        },
      })}
    >
      <TextField label="Name" name="name" hint="For example: Tech rescheduled." required />
      <TextField
        label="Code"
        name="code"
        hint="Lowercase letters, digits and underscores. It cannot change later."
        pattern="[a-z0-9_]{1,50}"
        required
      />
      <SelectField
        label="Means"
        name="stage"
        options={STAGE_OPTIONS}
        defaultValue="scheduled"
        hint="It cannot change later. Then choose which statuses lead to this one."
      />
      <SelectField label="Colour" name="tone" options={TONE_OPTIONS} defaultValue="neutral" />
    </RecordDialog>
  );
}

function EditDialog({ status }: { status: OrderStatusItem }) {
  return (
    <RecordDialog
      endpoint={api.orderStatuses.update}
      refresh={ORDER_QUERIES}
      button="Edit"
      title={`Edit ${status.name}`}
      done="Status saved"
      save="Save changes"
      version={status.version}
      toRequest={(read, form) => ({
        params: { id: status.id },
        body: {
          name: read('name'),
          tone: read('tone') as OrderStatusItem['tone'],
          sortOrder: Number(read('sortOrder') ?? status.sortOrder),
          active: form.has('active'),
          ...(form.has('isDefault') && !status.isDefault && { isDefault: true as const }),
        },
      })}
    >
      <TextField label="Name" name="name" defaultValue={status.name} required />
      <SelectField label="Colour" name="tone" options={TONE_OPTIONS} defaultValue={status.tone} />
      <TextField
        label="Position"
        name="sortOrder"
        type="number"
        min={0}
        max={10_000}
        defaultValue={status.sortOrder}
        hint="Lower numbers come first in lists."
      />
      <CheckField
        label="Can be chosen for orders"
        name="active"
        defaultChecked={status.active}
        disabled={status.isDefault}
      />
      <CheckField
        label={`Default for “${STAGES[status.stage]}”`}
        name="isDefault"
        defaultChecked={status.isDefault}
        disabled={status.isDefault}
      />
      {status.isDefault && <input type="hidden" name="active" value="on" />}
      <p className="text-sm text-muted">
        {status.isDefault
          ? 'This is the default of its stage, so it stays active. To change that, make another status the default.'
          : 'Imports and older clients use the default when they name only the stage.'}
      </p>
    </RecordDialog>
  );
}

function StepsDialog({
  status,
  statuses,
}: {
  status: OrderStatusItem;
  statuses: readonly OrderStatusItem[];
}) {
  const others = statuses.filter((other) => other.id !== status.id);
  const current = (id: string): StepChoice => {
    const step = status.next.find((s) => s.statusId === id);
    if (!step) return 'none';
    return step.needsOverride ? 'override' : 'allowed';
  };
  return (
    <RecordDialog
      endpoint={api.orderStatuses.update}
      refresh={ORDER_QUERIES}
      button="Steps"
      title={`Where ${status.name} can move`}
      done="Steps saved"
      save="Save steps"
      version={status.version}
      toRequest={(read) => ({
        params: { id: status.id },
        body: {
          next: others.flatMap((other): Step[] => {
            const choice = read(`step-${other.id}`) as StepChoice | undefined;
            if (!choice || choice === 'none') return [];
            return [{ statusId: other.id, needsOverride: choice === 'override' }];
          }),
        },
      })}
    >
      <p className="text-sm text-muted">
        A step that goes back along the line, such as from an install to scheduled, can only need an
        override: only people allowed to force a change can take it, with a reason.
      </p>
      <div className="grid max-h-[50vh] gap-3 overflow-y-auto pr-1">
        {others.map((other) => {
          const normal = stagesAllow(status.stage, other.stage);
          const choice = current(other.id);
          const options: Option[] = [
            ['none', 'Not allowed'],
            ...(normal ? [['allowed', 'Allowed'] as const] : []),
            ['override', 'Only with an override'],
          ];
          return (
            <SelectField
              key={other.id}
              label={other.active ? other.name : `${other.name} (hidden)`}
              name={`step-${other.id}`}
              options={options}
              defaultValue={!normal && choice === 'allowed' ? 'override' : choice}
              hint={STAGES[other.stage]}
            />
          );
        })}
      </div>
    </RecordDialog>
  );
}
