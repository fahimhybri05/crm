'use client';

import { api, type ResponseOf } from '@crm/contracts';
import {
  API_TOKEN_LIFETIMES,
  API_TOKEN_SCOPES,
  type ApiTokenLifetime,
  type ApiTokenScope,
} from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Notice, Tag, type Tone } from '@/components/ui/feedback';
import { CheckField, SelectField, TextField, type Option } from '@/components/ui/field';
import { useAction, usePaginatedApi } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';

type Token = ResponseOf<typeof api.apiTokens.list>['items'][number];
type Created = ResponseOf<typeof api.apiTokens.create>;

const REFRESH = [api.apiTokens.list.tag];

const SCOPE_LABELS: Readonly<Record<ApiTokenScope, [label: string, about: string]>> = {
  orders: ['Orders', 'Orders, their history and exceptions, with agents, sources and products'],
  customers: ['Customers', 'Customers, with phone and email masked'],
  leads: ['Leads', 'The leads inbox, with phone and email masked'],
  commission: ['Commission', 'Commission lines, payouts and agent pay'],
  reports: ['Reports', 'Reports and exports, ad spend included'],
  contact_details: [
    'Contact details',
    'Reveal a customer’s or lead’s phone and email, one at a time; each reveal is audited',
  ],
};

const STATE: Readonly<Record<Token['state'], [label: string, tone: Tone]>> = {
  active: ['Active', 'good'],
  expired: ['Expired', 'neutral'],
  revoked: ['Revoked', 'neutral'],
};
const TOKEN_STATES = ['active', 'expired', 'revoked'] as const;
const FILTERS = ['owner', 'state'] as const;
const STATE_OPTIONS: Option[] = TOKEN_STATES.map((state) => [state, STATE[state][0]] as const);
const LIFETIME_OPTIONS: Option[] = API_TOKEN_LIFETIMES.map(
  (days) => [String(days), days === 365 ? '1 year' : `${days} days`] as const,
);

export function ApiTokensPage() {
  const { can } = useSession();
  const seesAll = can('users.manage');
  const { values, set } = useFilters(FILTERS);
  const owner: 'me' | 'all' = seesAll && values.owner === 'all' ? 'all' : 'me';
  const parsedState = z.enum(TOKEN_STATES).safeParse(values.state);
  const state = parsedState.success ? parsedState.data : '';
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<Token | null>(null);
  const query = { limit: 50, owner, ...(state && { state }) };
  const paged = usePaginatedApi(
    api.apiTokens.list,
    { query },
    { filterKey: JSON.stringify(query) },
  );

  const columns = useMemo<ColumnDef<Token>[]>(
    () => [
      {
        id: 'name',
        header: 'Name',
        accessorKey: 'name',
        meta: { hideable: false },
        cell: ({ row }) => <span className="font-semibold">{row.original.name}</span>,
      },
      {
        id: 'hint',
        header: 'Token',
        accessorKey: 'hint',
        cell: ({ row }) => <code className="text-muted">{row.original.hint}</code>,
      },
      {
        id: 'state',
        header: 'State',
        accessorFn: (token) => STATE[token.state][0],
        cell: ({ row }) => {
          const [label, tone] = STATE[row.original.state];
          return <Tag tone={tone}>{label}</Tag>;
        },
      },
      {
        id: 'scopes',
        header: 'Can read',
        accessorFn: (token) => token.scopes.map((scope) => SCOPE_LABELS[scope][0]).join(', '),
      },
      ...(owner === 'all'
        ? [{ id: 'owner', header: 'Owner', accessorFn: (token: Token) => token.owner.name }]
        : []),
      {
        id: 'expiresAt',
        header: 'Ends',
        accessorKey: 'expiresAt',
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatTime(row.original.expiresAt)}</span>
        ),
      },
      {
        id: 'lastUsedAt',
        header: 'Last used',
        accessorFn: (token) => token.lastUsedAt ?? '',
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {row.original.lastUsedAt ? formatTime(row.original.lastUsedAt) : 'Never'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        meta: { hideable: false, pinned: 'right' as const },
        cell: ({ row: { original } }) =>
          original.state === 'active' ? (
            <span className="flex justify-end">
              <Button
                variant="quiet"
                className="h-7 px-2 text-xs"
                aria-label={`Revoke the token ${original.name}`}
                onClick={() => setRevoking(original)}
              >
                Revoke
              </Button>
            </span>
          ) : null,
      },
    ],
    [owner, setRevoking],
  );

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="API tokens"
          titleAs="h1"
          subtitle="Keys that let another system read from the CRM. A token reads only the areas ticked when it was made, never more than its owner may, and ends on its date."
          label="API tokens"
          gridId="api-tokens"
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
          getRowId={(token) => token.id}
          empty={
            <Empty
              title="No tokens here"
              description="Create a token when another system needs to read from the CRM."
            />
          }
          toolbarExtra={
            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                compact
                className="w-36"
                label="State"
                empty="Any state"
                options={STATE_OPTIONS}
                value={state}
                onChange={(event) => set({ state: event.target.value })}
              />
              {seesAll && (
                <SelectField
                  compact
                  className="w-40"
                  label="Owner"
                  options={[
                    ['me', 'My tokens'],
                    ['all', 'Everyone’s tokens'],
                  ]}
                  value={owner}
                  onChange={(event) => set({ owner: event.target.value === 'all' ? 'all' : '' })}
                />
              )}
              <Button variant="primary" onClick={() => setCreating(true)}>
                New token
              </Button>
            </div>
          }
        />
      </Panel>
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
      {revoking && <RevokeDialog token={revoking} onClose={() => setRevoking(null)} />}
    </ViewportPage>
  );
}

function CreateDialog({ onClose }: { onClose: () => void }) {
  const [created, setCreated] = useState<Created | null>(null);
  const [scopes, setScopes] = useState<ReadonlySet<ApiTokenScope>>(new Set());
  const [scopeError, setScopeError] = useState<string>();
  const create = useAction(api.apiTokens.create, REFRESH, setCreated);

  if (created) {
    return (
      <CreatedDialog
        created={created}
        onClose={() => {
          // Drop the token from the mutation cache too, so it lives nowhere once closed.
          create.reset();
          setCreated(null);
          onClose();
        }}
      />
    );
  }
  return (
    <Dialog
      title="New API token"
      description="The token reads as you, within the areas you tick. You see it once, so have the other system ready to store it."
      open
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (scopes.size === 0) {
            setScopeError('Tick at least one area');
            return;
          }
          setScopeError(undefined);
          const form = new FormData(event.currentTarget);
          create.mutate({
            request: {
              body: {
                name: String(form.get('name') ?? '').trim(),
                scopes: API_TOKEN_SCOPES.filter((scope) => scopes.has(scope)),
                lifetimeDays: Number(form.get('lifetimeDays')) as ApiTokenLifetime,
              },
            },
          });
        }}
      >
        <TextField
          label="Name"
          name="name"
          maxLength={100}
          hint="What will use it, such as Accounting export."
          required
        />
        <fieldset className="grid gap-2">
          <legend className="mb-1 font-medium">It can read</legend>
          {API_TOKEN_SCOPES.map((scope) => (
            <CheckField
              key={scope}
              name="scopes"
              checked={scopes.has(scope)}
              onChange={(event) => {
                const next = new Set(scopes);
                if (event.target.checked) next.add(scope);
                else next.delete(scope);
                setScopes(next);
              }}
              label={
                <>
                  <span className="font-medium">{SCOPE_LABELS[scope][0]}</span>
                  <span className="block text-sm text-muted">{SCOPE_LABELS[scope][1]}</span>
                </>
              }
            />
          ))}
          {scopeError && (
            <p role="alert" className="text-sm text-critical">
              {scopeError}
            </p>
          )}
        </fieldset>
        <SelectField
          label="Ends after"
          name="lifetimeDays"
          options={LIFETIME_OPTIONS}
          defaultValue="90"
          required
        />
        <ErrorNotice error={create.error} />
        <Button type="submit" variant="primary" pending={create.isPending}>
          Create token
        </Button>
      </form>
    </Dialog>
  );
}

/**
 * The only time the token is shown. It lives in this dialog's state until closed. Closing before
 * the token was copied asks first, since nothing can show it again.
 */
function CreatedDialog({ created, onClose }: { created: Created; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const close = () => (copied || leaving ? onClose() : setLeaving(true));
  return (
    <Dialog
      title={`Token created: ${created.item.name}`}
      description="Copy it now. It will not be shown again; if it is lost, revoke it and create another."
      open
      onClose={close}
    >
      <div className="grid gap-4">
        <TextField
          label="Token"
          value={created.token}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
          hint={`Send it as the header Authorization: Bearer <token>. It ends ${formatTime(created.item.expiresAt)}.`}
        />
        <Notice tone="warning">
          Anyone holding this token can read what it allows. Keep it out of email, chat and code.
        </Notice>
        {leaving && (
          <Notice tone="critical">
            You have not copied the token. Once this closes it cannot be shown again. Close anyway?
          </Notice>
        )}
        <div className="flex justify-end gap-2">
          <Button
            onClick={() =>
              navigator.clipboard
                ?.writeText(created.token)
                .then(() => setCopied(true))
                .catch(() => toast.error('Copying failed. Select the token and copy it by hand.'))
            }
          >
            {copied ? 'Copied' : 'Copy token'}
          </Button>
          <Button variant={leaving ? 'danger' : 'primary'} onClick={close}>
            {leaving ? 'Close without copying' : 'Done'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function RevokeDialog({ token, onClose }: { token: Token; onClose: () => void }) {
  const revoke = useAction(api.apiTokens.revoke, REFRESH, () => {
    toast.success(`Token ${token.name} revoked`);
    onClose();
  });
  return (
    <Dialog
      title={`Revoke the token ${token.name}?`}
      description={`${token.hint} stops working at once, for every system that uses it. This cannot be undone; create a new token if it is still needed.`}
      open
      onClose={onClose}
    >
      <ErrorNotice error={revoke.error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Keep it</Button>
        <Button
          variant="danger"
          pending={revoke.isPending}
          onClick={() =>
            revoke.mutate({ request: { params: { id: token.id } }, version: token.version })
          }
        >
          Revoke token
        </Button>
      </div>
    </Dialog>
  );
}
