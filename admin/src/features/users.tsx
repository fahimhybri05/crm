'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import type { FilterChipItem } from '@/components/filter-bar';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Notice, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { useAction, useApi, usePaginatedApi } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { RecordDialog } from './record-dialog';

type User = ResponseOf<typeof api.users.list>['items'][number];
type Access = User['access'];
type AccessKey = keyof Access;

const FILTERS = ['active', 'limit'] as const;
const VALID_LIMITS = new Set([25, 50, 100, 200]);
const RARELY_CHANGES = { staleTime: 5 * 60_000 };

function RoleChoices({ selected = [] }: { selected?: string[] }) {
  const { data } = useApi(api.users.roles, {}, RARELY_CHANGES);
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 font-medium">Roles</legend>
      {data?.items.map((role) => (
        <CheckField
          key={role.code}
          name="roles"
          value={role.code}
          defaultChecked={selected.includes(role.code)}
          label={role.requiresTwoFactor ? `${role.name} (needs two-factor)` : role.name}
        />
      ))}
    </fieldset>
  );
}

const INHERIT = 'As the roles give';
const SCOPE_OPTIONS = [
  ['all', 'Every order'],
  ['assigned', 'Orders assigned to them'],
  ['own', 'Their agent’s orders'],
] as const;
const ALLOW_OPTIONS = [
  ['true', 'Allowed'],
  ['false', 'Not allowed'],
] as const;
const TOGGLES = [
  ['canViewCommission', 'See commission amounts'],
  ['canChangeStatus', 'Change service status'],
  ['canExport', 'Export reports'],
  ['canViewLeads', 'Work the leads inbox'],
] as const satisfies readonly (readonly [Exclude<AccessKey, 'orderScope'>, string])[];

const toFormValue = (value: string | boolean | null) => (value === null ? '' : String(value));

/** Reads the access settings from the form, keeping only those that differ from `current`. */
function readAccess(form: FormData, current: Access | null): Partial<Access> {
  const changed: Partial<Access> = {};
  const scope = String(form.get('orderScope') ?? '');
  const orderScope = SCOPE_OPTIONS.find(([value]) => value === scope)?.[0] ?? null;
  if (!current || orderScope !== current.orderScope) changed.orderScope = orderScope;
  for (const [key] of TOGGLES) {
    const raw = String(form.get(key) ?? '');
    const value = raw === '' ? null : raw === 'true';
    if (!current || value !== current[key]) changed[key] = value;
  }
  return changed;
}

const readAgent = (form: FormData): string | null => String(form.get('agentId') ?? '') || null;

/** Which agent a login belongs to, and the user's own access settings. */
function AccessFields({ user }: { user?: User }) {
  const agents = useApi(api.reference.agents, {}, RARELY_CHANGES);
  const options = (agents.data?.items ?? []).map(
    (agent) => [agent.id, `${agent.code} · ${agent.displayName}`] as const,
  );
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 font-medium">Access</legend>
      <SelectField
        label="Agent"
        name="agentId"
        hint="Link an agent’s login so their orders are theirs. One login per agent."
        empty="Not an agent"
        options={options}
        defaultValue={user?.agent?.id ?? ''}
      />
      <SelectField
        label="Orders they see"
        name="orderScope"
        empty={INHERIT}
        options={SCOPE_OPTIONS}
        defaultValue={toFormValue(user?.access.orderScope ?? null)}
      />
      {TOGGLES.map(([key, label]) => (
        <SelectField
          key={key}
          label={label}
          name={key}
          empty={INHERIT}
          options={ALLOW_OPTIONS}
          defaultValue={toFormValue(user?.access[key] ?? null)}
        />
      ))}
      <p className="text-xs text-muted">
        A setting can only take away what the roles allow. Saving a change signs the user out.
      </p>
    </fieldset>
  );
}

function Actions({ user }: { user: User }) {
  const { user: me } = useSession();
  const isMe = user.id === me.id;
  return (
    <div className="flex justify-end">
      {!isMe && <ResetButton user={user} />}
      <RecordDialog
        endpoint={api.users.update}
        button="Edit"
        title={`Edit ${user.displayName}`}
        done="User saved"
        save="Save changes"
        version={user.version}
        toRequest={(read, form) => {
          const agentId = readAgent(form);
          const access = readAccess(form, user.access);
          return {
            params: { id: user.id },
            body: {
              displayName: read('displayName'),
              ...(!isMe && {
                roles: form.getAll('roles').map(String),
                active: form.has('active'),
                ...(agentId !== (user.agent?.id ?? null) && { agentId }),
                ...(Object.keys(access).length > 0 && { access }),
              }),
            },
          };
        }}
      >
        <TextField label="Name" name="displayName" defaultValue={user.displayName} required />
        {isMe ? (
          <p className="text-muted">Another Super Admin must change your roles.</p>
        ) : (
          <>
            <RoleChoices selected={user.roles} />
            <AccessFields user={user} />
            <CheckField label="Can sign in" name="active" defaultChecked={user.active} />
          </>
        )}
      </RecordDialog>
    </div>
  );
}

function ResetButton({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const reset = useAction(api.users.resetAccess, ['users']);
  const close = () => {
    setOpen(false);
    reset.reset();
  };
  return (
    <>
      <Button variant="quiet" onClick={() => setOpen(true)}>
        Reset access
      </Button>
      <Dialog
        title={`Reset access for ${user.displayName}?`}
        description="Their password and two-factor stop working at once, and they are signed out everywhere."
        open={open}
        onClose={close}
      >
        {reset.data ? (
          <TemporaryPassword value={reset.data.temporaryPassword} onClose={close} />
        ) : (
          <>
            <ErrorNotice error={reset.error} />
            <Button
              variant="danger"
              pending={reset.isPending}
              onClick={() => reset.mutate({ request: { params: { id: user.id } } })}
            >
              Reset access
            </Button>
          </>
        )}
      </Dialog>
    </>
  );
}

function TemporaryPassword({ value, onClose }: { value: string; onClose: () => void }) {
  return (
    <div className="grid gap-4">
      <p
        aria-label="Temporary password"
        className="rounded-md bg-ground p-4 text-center text-xl font-semibold select-all"
      >
        {value}
      </p>
      <Notice>
        Give this temporary password to the user in a safe way. It is not shown again, and they must
        change it when they sign in.
      </Notice>
      <Button onClick={onClose}>Done</Button>
    </div>
  );
}

type Role = ResponseOf<typeof api.users.roles>['items'][number];

/** Which roles must sign in with two-factor. None by default: each user chooses (ADR 0016). */
function RoleTwoFactor() {
  const [open, setOpen] = useState(false);
  const roles = useApi(api.users.roles, {}, RARELY_CHANGES);
  return (
    <>
      <Button variant="quiet" className="h-8 px-2.5 text-xs" onClick={() => setOpen(true)}>
        Two-factor by role
      </Button>
      <Dialog
        title="Two-factor by role"
        description="Off for every role means each user turns two-factor on or off on their account page. A role that requires it makes its users without two-factor set it up before they can go on, and they cannot turn it off."
        open={open}
        onClose={() => setOpen(false)}
      >
        <ErrorNotice error={roles.error} />
        <ul className="grid gap-2">
          {roles.data?.items.map((role) => (
            <RoleTwoFactorRow key={role.code} role={role} />
          ))}
        </ul>
      </Dialog>
    </>
  );
}

function RoleTwoFactorRow({ role }: { role: Role }) {
  const change = useAction(api.users.setRoleTwoFactor, ['users'], (updated) => {
    toast.success(
      updated.requiresTwoFactor
        ? `${updated.name} now requires two-factor`
        : `${updated.name} no longer requires two-factor`,
    );
  });
  const required = change.isPending
    ? (change.variables?.request?.body?.required ?? role.requiresTwoFactor)
    : role.requiresTwoFactor;
  return (
    <li className="grid gap-1">
      <label className="flex items-center justify-between gap-4">
        <span>{role.name}</span>
        <span className="flex items-center gap-2 text-muted">
          {required ? 'Required' : 'User’s choice'}
          <input
            type="checkbox"
            className="size-4"
            checked={required}
            disabled={change.isPending}
            aria-label={`${role.name} requires two-factor`}
            onChange={(event) =>
              change.mutate({
                request: { params: { code: role.code }, body: { required: event.target.checked } },
              })
            }
          />
        </span>
      </label>
      <ErrorNotice
        error={change.error}
        {...(change.variables && {
          onRetry: () => change.variables && change.mutate(change.variables),
        })}
      />
    </li>
  );
}

function AddUser() {
  const [open, setOpen] = useState(false);
  const create = useAction(api.users.create, ['users'], () => {
    toast.success('User added');
  });
  const close = () => {
    setOpen(false);
    create.reset();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      request: {
        body: {
          email: String(form.get('email')),
          displayName: String(form.get('displayName')),
          roles: form.getAll('roles').map(String),
          agentId: readAgent(form),
          // Only settings that differ from the roles are stored.
          access: Object.fromEntries(
            Object.entries(readAccess(form, null)).filter(([, value]) => value !== null),
          ),
        },
      },
    });
  };
  return (
    <>
      <Button variant="primary" className="h-8 px-2.5 text-xs" onClick={() => setOpen(true)}>
        Add user
      </Button>
      <Dialog title="Add a user" open={open} onClose={close}>
        {create.data ? (
          <TemporaryPassword value={create.data.temporaryPassword} onClose={close} />
        ) : (
          <form className="grid gap-4" onSubmit={submit}>
            <TextField label="Name" name="displayName" required />
            <TextField label="Email" name="email" type="email" required />
            <RoleChoices />
            <AccessFields />
            <ErrorNotice error={create.error} />
            <Button type="submit" variant="primary" pending={create.isPending}>
              Add user
            </Button>
          </form>
        )}
      </Dialog>
    </>
  );
}

export function UsersPage() {
  const { values, set } = useFilters(FILTERS);
  const activeFilter =
    values.active === 'true' || values.active === 'false' ? values.active : undefined;
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;

  const filterKey = `${activeFilter ?? ''}:${limit}`;
  const rolesQuery = useApi(api.users.roles, {}, RARELY_CHANGES);
  const paged = usePaginatedApi(
    api.users.list,
    {
      query: {
        limit,
        ...(activeFilter && { active: activeFilter }),
      },
    },
    { filterKey },
  );

  const roleMap = useMemo(
    () => new Map((rolesQuery.data?.items ?? []).map((role) => [role.code, role.name])),
    [rolesQuery.data],
  );

  const columns = useMemo<ColumnDef<User>[]>(
    () => [
      {
        id: 'name',
        header: 'User',
        accessorFn: (user) => `${user.displayName} ${user.email}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original: user } }) => (
          <div>
            <span className="font-semibold">{user.displayName}</span>
            <div className="text-muted">{user.email}</div>
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (user) => (user.active ? 'Active' : 'Inactive'),
        meta: {
          headerFilter: {
            type: 'singleSelect',
            value: activeFilter ?? '',
            options: [
              ['true', 'Active users'],
              ['false', 'Inactive users'],
            ],
            onChange: (active) => set({ active }),
          },
        },
        cell: ({ row }) =>
          row.original.active ? <Tag tone="good">Active</Tag> : <Tag>Inactive</Tag>,
      },
      {
        id: 'roles',
        header: 'Roles',
        accessorFn: (user) => user.roles.map((code) => roleMap.get(code) ?? code).join(', '),
        meta: { filterVariant: 'text' },
        cell: ({ row }) => row.original.roles.map((code) => roleMap.get(code) ?? code).join(', '),
      },
      {
        id: 'agent',
        header: 'Agent',
        accessorFn: (user) => user.agent?.code ?? '',
        meta: { filterVariant: 'text' },
        cell: ({ row }) =>
          row.original.agent ? (
            <span title={row.original.agent.name}>{row.original.agent.code}</span>
          ) : (
            <span className="text-muted">—</span>
          ),
      },
      {
        id: 'twoFactor',
        header: 'Two-factor',
        accessorFn: (user) => (user.twoFactorEnabled ? 'On' : 'Off'),
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: [
            ['On', 'On'],
            ['Off', 'Off'],
          ],
        },
        cell: ({ row }) =>
          row.original.twoFactorEnabled ? <Tag tone="good">On</Tag> : <Tag>Off</Tag>,
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        meta: { hideable: false, pinned: 'right' },
        cell: ({ row }) => <Actions user={row.original} />,
      },
    ],
    [activeFilter, roleMap, set],
  );

  const chips: FilterChipItem[] = activeFilter
    ? [
        {
          key: 'active',
          label: 'Status',
          value: activeFilter === 'true' ? 'Active only' : 'Inactive only',
          onClear: () => set({ active: '' }),
        },
      ]
    : [];

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Users"
          titleAs="h1"
          label="Users"
          gridId="users"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          toolbarExtra={
            <>
              <RoleTwoFactor />
              <AddUser />
            </>
          }
          segments={{
            label: 'User status',
            value: activeFilter ?? '',
            items: [
              { value: '', label: 'All' },
              { value: 'true', label: 'Active' },
              { value: 'false', label: 'Inactive' },
            ],
            onChange: (active) => set({ active }),
          }}
          activeChips={chips}
          onClearAllFilters={() => set({ active: '' })}
          pageSize={{
            value: limit,
            onChange: (nextLimit) => set({ limit: String(nextLimit) }),
          }}
          empty={<Empty title="No users" />}
        />
      </Panel>
    </ViewportPage>
  );
}
