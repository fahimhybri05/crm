'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Empty, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { useSession } from '@/lib/session';
import { RecordDialog } from './record-dialog';

type Agent = ResponseOf<typeof api.reference.agents>['items'][number];
type Source = ResponseOf<typeof api.reference.sources>['items'][number];

const CODE_HINT = 'Letters, digits and underscores. It cannot change later.';
const SYSTEMS = [
  ['oasys', 'Portal login'],
  ['folder', 'Name in the spreadsheet'],
] as const;

export function TeamPage() {
  const { can } = useSession();
  const canManage = can('reference.manage');
  const agents = useApi(api.reference.agents);
  const sources = useApi(api.reference.sources);

  const agentColumns = useMemo<ColumnDef<Agent>[]>(
    () => [
      {
        id: 'name',
        header: 'Agent',
        accessorFn: (agent) => `${agent.displayName} ${agent.code}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original: agent } }) => (
          <div>
            <span className="font-semibold">{agent.displayName}</span>
            <div className="text-muted">{agent.code}</div>
          </div>
        ),
      },
      {
        id: 'team',
        header: 'Team',
        accessorFn: (agent) => agent.team ?? '',
        meta: { filterVariant: 'multiSelect' },
        cell: ({ row }) => row.original.team ?? '—',
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (agent) => (agent.active ? 'Active' : 'Inactive'),
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: [
            ['Active', 'Active'],
            ['Inactive', 'Inactive'],
          ],
        },
        cell: ({ row }) =>
          row.original.active ? <Tag tone="good">Active</Tag> : <Tag>Inactive</Tag>,
      },
      {
        id: 'aliases',
        header: 'Also known as',
        accessorFn: (agent) => agent.aliases.map((a) => a.alias).join(', '),
        meta: { filterVariant: 'text' },
        cell: ({ row }) =>
          row.original.aliases
            .map(({ system, alias }) => (system === 'oasys' ? `${alias} (portal)` : alias))
            .join(', ') || '—',
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original: agent } }) => (
                <div className="flex justify-end">
                  <RecordDialog
                    endpoint={api.reference.addAgentAlias}
                    button="Add login"
                    title={`Add a login or name for ${agent.displayName}`}
                    done="Login added"
                    save="Add login"
                    toRequest={(read) => ({
                      params: { id: agent.id },
                      body: {
                        system:
                          read('system') === 'folder' ? ('folder' as const) : ('oasys' as const),
                        alias: read('alias') ?? '',
                      },
                    })}
                  >
                    <SelectField label="Where it is used" name="system" options={SYSTEMS} />
                    <TextField label="Login or name" name="alias" required />
                  </RecordDialog>
                  <RecordDialog
                    endpoint={api.reference.updateAgent}
                    button="Edit"
                    title={`Edit ${agent.displayName}`}
                    done="Agent saved"
                    save="Save changes"
                    version={agent.version}
                    toRequest={(read, form) => ({
                      params: { id: agent.id },
                      body: {
                        displayName: read('displayName'),
                        team: read('team') ?? null,
                        active: form.has('active'),
                      },
                    })}
                  >
                    <TextField
                      label="Name"
                      name="displayName"
                      defaultValue={agent.displayName}
                      required
                    />
                    <TextField label="Team" name="team" defaultValue={agent.team ?? ''} />
                    <CheckField
                      label="Can be chosen for new orders"
                      name="active"
                      defaultChecked={agent.active}
                    />
                  </RecordDialog>
                </div>
              ),
            } satisfies ColumnDef<Agent>,
          ]
        : []),
    ],
    [canManage],
  );

  const sourceColumns = useMemo<ColumnDef<Source>[]>(
    () => [
      {
        id: 'name',
        header: 'Source',
        accessorFn: (source) => `${source.name} ${source.code}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original: source } }) => (
          <div>
            <span className="font-semibold">{source.name}</span>
            <div className="text-muted">{source.code}</div>
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (source) => (source.active ? 'Active' : 'Inactive'),
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: [
            ['Active', 'Active'],
            ['Inactive', 'Inactive'],
          ],
        },
        cell: ({ row }) =>
          row.original.active ? <Tag tone="good">Active</Tag> : <Tag>Inactive</Tag>,
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original: source } }) => (
                <div className="flex justify-end">
                  <RecordDialog
                    endpoint={api.reference.updateSource}
                    button="Edit"
                    title={`Edit ${source.name}`}
                    done="Source saved"
                    save="Save changes"
                    version={source.version}
                    toRequest={(read, form) => ({
                      params: { id: source.id },
                      body: { name: read('name'), active: form.has('active') },
                    })}
                  >
                    <TextField label="Name" name="name" defaultValue={source.name} required />
                    <CheckField
                      label="Can be chosen for new orders"
                      name="active"
                      defaultChecked={source.active}
                    />
                  </RecordDialog>
                </div>
              ),
            } satisfies ColumnDef<Source>,
          ]
        : []),
    ],
    [canManage],
  );

  return (
    <Page
      title="Agents and sources"
      about="Portal logins tell the CRM whose sale it was. When a login and the credited agent differ, an admin decides."
    >
      <Panel flush>
        <DataTable
          title="Agents"
          label="Agents"
          gridId="agents"
          maxHeight="max-h-[45dvh]"
          query={agents}
          columns={agentColumns}
          toolbarExtra={
            canManage && (
              <RecordDialog
                endpoint={api.reference.createAgent}
                variant="primary"
                className="h-8 px-2.5 text-xs"
                button="Add agent"
                title="Add an agent"
                done="Agent added"
                save="Add agent"
                toRequest={(read) => ({
                  body: {
                    code: read('code') ?? '',
                    displayName: read('displayName') ?? '',
                    team: read('team'),
                  },
                })}
              >
                <TextField label="Name" name="displayName" required />
                <TextField label="Code" name="code" hint={CODE_HINT} required />
                <TextField label="Team" name="team" />
              </RecordDialog>
            )
          }
          empty={<Empty title="No agents yet" />}
        />
      </Panel>
      <Panel flush>
        <DataTable
          title="Lead sources"
          label="Lead sources"
          gridId="sources"
          maxHeight="max-h-[45dvh]"
          query={sources}
          columns={sourceColumns}
          toolbarExtra={
            canManage && (
              <RecordDialog
                endpoint={api.reference.createSource}
                variant="primary"
                className="h-8 px-2.5 text-xs"
                button="Add source"
                title="Add a lead source"
                done="Source added"
                save="Add source"
                toRequest={(read) => ({
                  body: { code: read('code') ?? '', name: read('name') ?? '' },
                })}
              >
                <TextField label="Name" name="name" required />
                <TextField label="Code" name="code" hint={CODE_HINT} required />
              </RecordDialog>
            )
          }
          empty={<Empty title="No sources yet" />}
        />
      </Panel>
    </Page>
  );
}
