'use client';

import { api, toHttpRequest, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { Download, Lock, LockOpen, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable, type GridSegmentGroup } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Notice, Tag } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney, formatNumber, plural } from '@/lib/format';
import { useReferenceOptions } from '@/lib/reference';
import {
  formLevelError,
  MONEY_HINT,
  moneyField,
  optionalText,
  requiredText,
  showServerIssues,
  useDialogForm,
} from '@/lib/forms';
import { useSession } from '@/lib/session';
import { formatMonth, Money, MonthNavigator, useMonth } from './agent-pay-parts';

type Month = ResponseOf<typeof api.commission.month>;
type AgentRow = Month['agents'][number];
type Multiplier = ResponseOf<typeof api.commission.multipliers>['items'][number];
type Preview = ResponseOf<typeof api.commission.recalculate>;
type PayoutRow = ResponseOf<typeof api.commission.payouts>['items'][number];
type View = 'commission' | 'payouts';

const REFRESH = [api.commission.month.tag, api.agentPay.summary.tag] as const;
const formatMultiplier = (basisPoints: number): string =>
  `×${(basisPoints / 10_000).toLocaleString('en-CA', { maximumFractionDigits: 4 })}`;

export function CommissionMonthPage() {
  const { can } = useSession();
  const { month, current, previous, next, setMonth } = useMonth();
  const query = useApi(api.commission.month, { params: { month } });
  const canChange = can('commission.rates');
  const [recalculating, setRecalculating] = useState(false);
  const [closing, setClosing] = useState<'close' | 'reopen' | null>(null);
  const [view, setView] = useState<View>('commission');
  const data = query.data;
  const isOpen = data?.status !== 'closed';
  const segments: GridSegmentGroup = {
    label: 'Month views',
    value: view,
    onChange: (value) => setView(value as View),
    items: [
      { value: 'commission', label: 'Commission' },
      { value: 'payouts', label: 'Agent payouts' },
    ],
  };

  const columns = useMemo<ColumnDef<AgentRow>[]>(
    () => [
      {
        id: 'agent',
        header: 'Agent',
        accessorFn: (row) => row.agent.name,
        meta: { hideable: false, minWidth: '12rem' },
        cell: ({ row: { original } }) => (
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href={`/agent-pay/${original.agent.id}`}
              className="font-semibold hover:text-primary hover:underline"
            >
              {original.agent.name}
            </Link>
            {original.inactive && <span className="text-muted">(inactive)</span>}
            {!original.earnsPayout && <Tag>No payout</Tag>}
            {original.rateMissingLines > 0 && (
              <Tag tone="warning">{formatNumber(original.rateMissingLines)} at $0</Tag>
            )}
          </span>
        ),
      },
      {
        id: 'orders',
        header: 'Orders',
        accessorFn: (row) => row.orders,
        meta: { numeric: true },
        cell: ({ getValue }) => (
          <span className="tabular-nums">{formatNumber(getValue<number>())}</span>
        ),
      },
      {
        id: 'dealer',
        header: 'Dealer earns',
        accessorFn: (row) => row.dealerCents,
        meta: { numeric: true },
        cell: ({ getValue }) => <Money cents={getValue<number>()} />,
      },
      {
        id: 'agentPay',
        header: 'Agent earns',
        accessorFn: (row) => row.agentCents,
        meta: { numeric: true },
        cell: ({ getValue }) => <Money cents={getValue<number>()} />,
      },
      {
        id: 'kept',
        header: 'Dealer keeps',
        accessorFn: (row) => row.dealerCents - row.agentCents,
        meta: { numeric: true },
        cell: ({ getValue }) => <Money cents={getValue<number>()} strong />,
      },
    ],
    [],
  );

  return (
    <ViewportPage>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <h1>Commission month</h1>
          <p className="max-w-prose text-xs text-muted">
            What the provider pays the dealer for installs of the month, what the agents earn, and
            what the dealer keeps.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MonthNavigator
            month={month}
            current={current}
            previous={previous}
            next={next}
            onChange={setMonth}
          />
          {canChange && (
            <Button asChild variant="secondary">
              <Link href="/agent-pay/rates">Rate cards</Link>
            </Button>
          )}
          <Button asChild variant="secondary">
            <Link href="/commission/pnl">Dealer P&amp;L</Link>
          </Button>
          {can('reports.export') && can('payouts.view') && (
            <Button asChild variant="secondary">
              <a
                href={`/api/v1${toHttpRequest(api.commission.agentReport, { query: { month } }).url}`}
                download
              >
                <Download aria-hidden />
                Agent report
              </a>
            </Button>
          )}
          {canChange && isOpen && (
            <Button variant="secondary" onClick={() => setRecalculating(true)}>
              <RefreshCw aria-hidden />
              Recalculate
            </Button>
          )}
          {canChange && data && (
            <Button
              variant={isOpen ? 'primary' : 'secondary'}
              onClick={() => setClosing(isOpen ? 'close' : 'reopen')}
            >
              {isOpen ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
              {isOpen ? 'Close month' : 'Reopen'}
            </Button>
          )}
        </div>
      </header>

      {query.error ? (
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        data && (
          <dl
            className={cn(
              'glass-panel grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-[22px] border bg-line/70 lg:grid-cols-4',
              query.isPlaceholderData && 'opacity-70 transition-opacity',
            )}
          >
            <Figure
              name="Tier"
              value={String(data.tier)}
              note={`${data.tierIsFinal ? 'Final' : 'Provisional'} · ${plural(data.installCount, 'install')}`}
            />
            <Figure
              name="Dealer earns"
              value={formatMoney(data.dealerCents)}
              note={
                data.clawbackCents !== 0
                  ? `Clawbacks ${formatMoney(data.clawbackCents)}`
                  : 'No clawbacks'
              }
            />
            <Figure
              name="Agents earn"
              value={formatMoney(data.agentCents)}
              note="Agent lines of the month"
            />
            <Figure
              name="Dealer keeps"
              value={formatMoney(data.keptCents)}
              note={data.status === 'closed' ? 'Month closed' : 'Month open'}
              strong
            />
          </dl>
        )
      )}

      {data && data.rateMissingLines > 0 && (
        <Notice className="shrink-0">
          {data.rateMissingLines === 1
            ? '1 line of this month was written at $0'
            : `${formatNumber(data.rateMissingLines)} lines of this month were written at $0`}{' '}
          because a product had no rate.{' '}
          {canChange
            ? 'Set the rates on the rate cards, then recalculate the month.'
            : 'Ask someone who manages rates to set them and recalculate the month.'}
        </Notice>
      )}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel flush fillHeight>
          {view === 'payouts' ? (
            <Payouts month={month} segments={segments} refetchMonth={query.refetch} />
          ) : (
            <DataTable
              fillHeight
              segments={segments}
              title={formatMonth(month)}
              subtitle="Each agent's orders of the month and the commission on them."
              label={`Commission by agent for ${formatMonth(month)}`}
              gridId="commission-month"
              query={{
                data: data && { items: data.agents },
                error: query.error,
                isPending: query.isPending,
                isPlaceholderData: query.isPlaceholderData,
                isFetching: query.isFetching,
                refetch: query.refetch,
              }}
              columns={columns}
              getRowId={(row) => row.agent.id}
              empty={
                <Empty
                  illustration="no-data"
                  title="No commission this month"
                  description="Lines appear here as orders of the month are installed."
                />
              }
            />
          )}
        </Panel>
        <Multipliers month={month} canChange={canChange && isOpen} />
      </div>

      {recalculating && <RecalculateDialog month={month} onClose={() => setRecalculating(false)} />}
      {closing && <CloseDialog month={month} action={closing} onClose={() => setClosing(null)} />}
    </ViewportPage>
  );
}

function Figure({
  name,
  value,
  note,
  strong = false,
}: {
  name: string;
  value: string;
  note: ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="grid content-start gap-0.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
      <dt className="text-xs font-medium text-muted">{name}</dt>
      <dd
        className={cn(
          'text-xl tracking-tight tabular-nums md:text-2xl',
          strong ? 'font-bold' : 'font-semibold',
        )}
      >
        {value}
      </dd>
      <dd className="text-xs text-muted">{note}</dd>
    </div>
  );
}

function RecalculateDialog({ month, onClose }: { month: string; onClose: () => void }) {
  // The preview changes nothing on the server, so it is read like any other query.
  const look = useApi(
    api.commission.recalculate,
    { params: { month }, body: {} },
    { staleTime: 0 },
  );
  const preview: Preview | undefined = look.data;
  const apply = useAction(api.commission.recalculate, REFRESH, (result) => {
    toast.success(`Recalculated ${plural(result.changes.length, 'line')}`);
    onClose();
  });
  const diff = (layer: 'dealer' | 'agent') =>
    preview ? preview.afterCents[layer] - preview.beforeCents[layer] : 0;

  return (
    <Dialog
      title={`Recalculate ${formatMonth(month)}`}
      description="Reprices every line of the month at the rates, tier and multipliers in force now. Nothing changes until you apply."
      open
      onClose={onClose}
    >
      {look.isPending && <p className="text-muted">Working out the changes…</p>}
      <ErrorNotice error={look.error} onRetry={() => void look.refetch()} />
      {preview && (
        <div className="grid gap-4">
          <dl className="grid grid-cols-3 gap-x-4 gap-y-1 text-sm">
            <span />
            <dt className="text-right text-muted">Now</dt>
            <dt className="text-right text-muted">After</dt>
            {(['dealer', 'agent'] as const).map((layer) => (
              <div key={layer} className="contents">
                <dt>{layer === 'dealer' ? 'Dealer earns' : 'Agents earn'}</dt>
                <dd className="text-right">
                  <Money cents={preview.beforeCents[layer]} />
                </dd>
                <dd className="text-right">
                  <Money cents={preview.afterCents[layer]} strong />
                  {diff(layer) !== 0 && (
                    <span className="block text-xs">
                      <Money cents={diff(layer)} showSign />
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {preview.changes.length === 0 ? (
            <p className="text-muted">Every line is already at today's rates. Nothing to change.</p>
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-xl border">
              <table className="w-full text-sm">
                <caption className="sr-only">Lines that change</caption>
                <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Order</th>
                    <th className="px-3 py-2 font-medium">Line</th>
                    <th className="px-3 py-2 text-right font-medium">Now</th>
                    <th className="px-3 py-2 text-right font-medium">After</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.changes.map((change, index) => (
                    <tr key={`${change.order.id}-${change.layer}-${index}`} className="border-t">
                      <td className="px-3 py-1.5">
                        <span className="font-medium">{change.order.customerName}</span>
                        {change.order.orderNumber && (
                          <span className="block text-xs text-muted">
                            {change.order.orderNumber}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        {change.product.name}
                        <span className="block text-xs text-muted">
                          {change.layer === 'dealer' ? 'Dealer' : change.agent.name}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {change.beforeCents === null ? '—' : <Money cents={change.beforeCents} />}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {change.afterCents === null ? (
                          'Removed'
                        ) : (
                          <>
                            <Money cents={change.afterCents} strong />
                            {change.rateMissing && (
                              <span className="block text-xs text-warning">No rate</span>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ErrorNotice error={apply.error} />
          {apply.error && (
            <p className="text-sm text-muted">
              If the month changed since this preview, close and recalculate again.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            {preview.changes.length > 0 && (
              <Button
                variant="primary"
                pending={apply.isPending}
                onClick={() =>
                  apply.mutate({
                    request: { params: { month }, body: { confirm: preview.checksum } },
                  })
                }
              >
                Apply {plural(preview.changes.length, 'change')}
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Multipliers({ month, canChange }: { month: string; canChange: boolean }) {
  const query = useApi(api.commission.multipliers, { query: { month } });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Multiplier | null>(null);
  const remove = useAction(api.commission.updateMultiplier, REFRESH, () => {
    setRemoving(null);
    toast.success('Multiplier removed');
  });
  const items: Multiplier[] = query.data?.items ?? [];
  return (
    <Panel
      title="Multipliers"
      description="Raise or lower an agent's pay for the month."
      actions={
        canChange && (
          <Button
            variant="secondary"
            className="h-8 px-2.5 text-xs"
            onClick={() => setAdding(true)}
          >
            Add
          </Button>
        )
      }
      className="min-h-0 overflow-y-auto"
    >
      <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      {canChange && <Suggestions month={month} />}
      {items.length === 0 && !query.isPending ? (
        <p className="text-sm text-muted">Every agent is paid at ×1 this month.</p>
      ) : (
        <ul className="grid gap-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2"
            >
              <span className="min-w-0">
                <span className="font-semibold">{item.agent.name}</span>
                <span className="block text-xs text-muted">
                  {item.source ? item.source.name : 'Every source'}
                  {item.note && ` · ${item.note}`}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="font-semibold tabular-nums">
                  {formatMultiplier(item.basisPoints)}
                </span>
                {canChange && (
                  <Button
                    variant="quiet"
                    className="h-7 px-2 text-xs"
                    aria-label={`Remove the multiplier of ${item.agent.name}`}
                    onClick={() => {
                      remove.reset();
                      setRemoving(item);
                    }}
                  >
                    Remove
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {adding && <AddMultiplierDialog month={month} onClose={() => setAdding(false)} />}
      {removing && (
        <Dialog
          title={`Remove the ${formatMultiplier(removing.basisPoints)} multiplier of ${removing.agent.name}?`}
          description={`${removing.source ? removing.source.name : 'Every source'}, ${formatMonth(month)}. The agent's lines of the month are repriced at ×1 within a minute.`}
          open
          onClose={() => setRemoving(null)}
        >
          <ErrorNotice error={remove.error} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              Keep it
            </Button>
            <Button
              variant="primary"
              pending={remove.isPending}
              onClick={() =>
                remove.mutate({
                  request: { params: { id: removing.id }, body: { removed: true } },
                  version: removing.version,
                })
              }
            >
              Remove multiplier
            </Button>
          </div>
        </Dialog>
      )}
    </Panel>
  );
}

type Suggestion = ResponseOf<typeof api.multiplierSuggestions.list>['items'][number];

/**
 * Bonus multipliers the team's install count has reached under Business rules. Nothing is applied
 * until the Super Admin confirms one, in a dialog that names every agent it applies to.
 */
function Suggestions({ month }: { month: string }) {
  const query = useApi(api.multiplierSuggestions.list, { params: { month } });
  const [confirming, setConfirming] = useState<Suggestion | null>(null);
  const apply = useAction(api.multiplierSuggestions.apply, REFRESH, (result) => {
    setConfirming(null);
    toast.success(
      `${result.created} ${result.created === 1 ? 'multiplier' : 'multipliers'} added. The month is repriced within a minute.`,
    );
  });
  const data = query.data;
  if (query.error) {
    return <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (!data || (data.items.length === 0 && data.unknownSources.length === 0)) return null;
  return (
    <div className="mb-3 grid gap-2">
      {data.items.map((item) => (
        <div
          key={`${item.source?.id ?? 'any'}-${item.fromInstalls}`}
          role="status"
          className="grid gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5"
        >
          <p className="text-sm">
            The team reached {item.fromInstalls.toLocaleString('en-CA')} installs (
            {data.installCount.toLocaleString('en-CA')} now). Business rules suggest{' '}
            <span className="font-semibold">{formatMultiplier(item.basisPoints)}</span>
            {item.source ? ` on ${item.source.name}` : ' on every source'} for {item.agents.length}{' '}
            {item.agents.length === 1 ? 'agent' : 'agents'}.
          </p>
          <div>
            <Button
              variant="secondary"
              className="h-8 px-2.5 text-xs"
              onClick={() => {
                apply.reset();
                setConfirming(item);
              }}
            >
              Review and apply
            </Button>
          </div>
        </div>
      ))}
      {data.unknownSources.length > 0 && (
        <Notice tone="warning">
          Business rules name {data.unknownSources.length === 1 ? 'a source' : 'sources'} that no
          active lead source has: {data.unknownSources.join(', ')}. Those rules are not suggested.
        </Notice>
      )}
      {confirming && (
        <Dialog
          title={`Apply ${formatMultiplier(confirming.basisPoints)} to ${confirming.agents.length} ${confirming.agents.length === 1 ? 'agent' : 'agents'}?`}
          description={`${confirming.source ? confirming.source.name : 'Every source'}, ${formatMonth(month)}. Each agent gets a multiplier, audited, and their lines of the month are repriced within a minute. You can remove any of them afterwards.`}
          open
          onClose={() => setConfirming(null)}
        >
          <ul className="max-h-60 overflow-y-auto rounded-xl border px-3 py-2 text-sm">
            {confirming.agents.map((agent) => (
              <li key={agent.id}>{agent.name}</li>
            ))}
          </ul>
          {/* Applying again retries; a changed suggestion asks for a reload in its message. */}
          <ErrorNotice error={apply.error} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirming(null)}>
              Not now
            </Button>
            <Button
              variant="primary"
              pending={apply.isPending}
              onClick={() =>
                apply.mutate({
                  request: {
                    params: { month },
                    body: {
                      fromInstalls: confirming.fromInstalls,
                      basisPoints: confirming.basisPoints,
                      sourceId: confirming.source?.id ?? null,
                      agentIds: confirming.agents.map((agent) => agent.id),
                    },
                  },
                })
              }
            >
              Apply multiplier
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

const multiplierForm = z.object({
  agentId: z.string().min(1, 'Pick an agent.'),
  sourceId: z.string().transform((value) => value || null),
  factor: z
    .string()
    .trim()
    .transform((value, context) => {
      const basisPoints = Math.round(Number(value) * 10_000);
      if (!value || !Number.isFinite(basisPoints) || basisPoints < 1 || basisPoints > 100_000) {
        context.addIssue({ code: 'custom', message: 'Use a number above 0 and at most 10.' });
        return z.NEVER;
      }
      return basisPoints;
    }),
  note: optionalText(1000),
});
const MULTIPLIER_FIELDS = {
  agentId: 'agentId',
  sourceId: 'sourceId',
  basisPoints: 'factor',
  note: 'note',
} as const;

function AddMultiplierDialog({ month, onClose }: { month: string; onClose: () => void }) {
  const { agents, sources } = useReferenceOptions({ activeOnly: true });
  const { register, handleSubmit, setError, formState } = useDialogForm(multiplierForm, {
    agentId: '',
    sourceId: '',
    factor: '1.5',
    note: '',
  });
  const { errors } = formState;
  const action = useAction(api.commission.createMultiplier, REFRESH, () => {
    toast.success('Multiplier added. The month is repriced within a minute.');
    onClose();
  });
  const submit = handleSubmit(({ factor, ...values }) =>
    action.mutate(
      { request: { body: { ...values, month, basisPoints: factor } } },
      { onError: (error) => showServerIssues(error, setError, MULTIPLIER_FIELDS) },
    ),
  );
  return (
    <Dialog title={`Add a multiplier for ${formatMonth(month)}`} open onClose={onClose}>
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <SelectField
          label="Agent"
          options={agents}
          empty="Pick an agent"
          error={errors.agentId?.message}
          {...register('agentId')}
        />
        <SelectField
          label="Source"
          options={sources}
          empty="Every source"
          error={errors.sourceId?.message}
          {...register('sourceId')}
        />
        <TextField
          label="Multiply pay by"
          type="number"
          step="0.0001"
          min="0.0001"
          max="10"
          hint="1.5 pays 150%. 0.5 pays half. A source multiplier wins over the every-source one."
          error={errors.factor?.message}
          {...register('factor')}
        />
        <TextField
          label="Note"
          maxLength={1000}
          error={errors.note?.message}
          {...register('note')}
        />
        <ErrorNotice error={formLevelError(action.error, MULTIPLIER_FIELDS)} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          Add multiplier
        </Button>
      </form>
    </Dialog>
  );
}

const closeForm = z.object({ reason: optionalText(1000) });
const reopenForm = z.object({ reason: requiredText(1000, 'Say why the month is reopened.') });
const REASON_FIELDS = { reason: 'reason' } as const;

function CloseDialog({
  month,
  action,
  onClose,
}: {
  month: string;
  action: 'close' | 'reopen';
  onClose: () => void;
}) {
  const refresh = [...REFRESH, api.commission.payouts.tag] as const;
  const close = useAction(api.commission.closeMonth, refresh, (result) => {
    toast.success(`${formatMonth(month)} closed at tier ${result.finalTier}`);
    onClose();
  });
  const reopen = useAction(api.commission.reopenMonth, refresh, () => {
    toast.success(`${formatMonth(month)} reopened`);
    onClose();
  });
  const current = action === 'close' ? close : reopen;
  // A closing note may be blank; a reopening needs its reason.
  const { register, handleSubmit, setError, formState } = useDialogForm<
    { reason: string },
    { reason: string | null }
  >(action === 'close' ? closeForm : reopenForm, { reason: '' });
  const onError = (error: Error) => showServerIssues(error, setError, REASON_FIELDS);
  const submit = handleSubmit(({ reason }) => {
    if (action === 'close') {
      close.mutate({ request: { params: { month }, body: { reason } } }, { onError });
    } else {
      reopen.mutate(
        { request: { params: { month }, body: { reason: reason ?? '' } } },
        { onError },
      );
    }
  });
  return (
    <Dialog
      title={action === 'close' ? `Close ${formatMonth(month)}?` : `Reopen ${formatMonth(month)}?`}
      description={
        action === 'close'
          ? 'Brings every order of the month up to date, then freezes its tier and locks its lines. Later changes to its orders count in the next open month. Agents can then be marked paid.'
          : "The tier follows the install count again and the month's lines can change. Unmark any payout of the month first."
      }
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextArea
          label={action === 'close' ? 'Note (optional)' : 'Why reopen it?'}
          maxLength={1000}
          error={formState.errors.reason?.message}
          {...register('reason')}
        />
        <ErrorNotice error={formLevelError(current.error, REASON_FIELDS)} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" pending={current.isPending}>
            {action === 'close' ? `Close ${formatMonth(month)}` : `Reopen ${formatMonth(month)}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Payouts({
  month,
  segments,
  refetchMonth,
}: {
  month: string;
  segments: GridSegmentGroup;
  /** The month's figures above the table move with the payouts, so they refresh together. */
  refetchMonth: () => unknown;
}) {
  const { can } = useSession();
  const query = useApi(api.commission.payouts, { params: { month } });
  const [paying, setPaying] = useState<PayoutRow | null>(null);
  const [unmarking, setUnmarking] = useState<PayoutRow | null>(null);
  const canPay = can('commission.pay');
  const isClosed = query.data?.status === 'closed';
  const columns = useMemo<ColumnDef<PayoutRow>[]>(
    () => [
      {
        id: 'agent',
        header: 'Agent',
        accessorFn: (row) => row.agent.name,
        meta: { hideable: false, minWidth: '12rem' },
        cell: ({ row: { original } }) => (
          <Link
            href={`/agent-pay/${original.agent.id}`}
            className="font-semibold hover:text-primary hover:underline"
          >
            {original.agent.name}
            {original.inactive && <span className="ml-2 font-normal text-muted">(inactive)</span>}
          </Link>
        ),
      },
      {
        id: 'products',
        header: 'Products',
        enableSorting: false,
        meta: { minWidth: '14rem' },
        cell: ({ row: { original } }) => (
          <span className="text-sm text-muted">
            {original.products
              .map((item) => `${item.product.name} ×${formatNumber(item.units)}`)
              .join(', ') || 'None'}
          </span>
        ),
      },
      {
        id: 'owed',
        header: 'Owed',
        accessorFn: (row) => row.owedCents,
        meta: { numeric: true },
        cell: ({ getValue }) => <Money cents={getValue<number>()} strong />,
      },
      {
        id: 'paid',
        header: 'Paid',
        accessorFn: (row) => row.payout?.paidCents ?? -1,
        meta: { numeric: true },
        cell: ({ row: { original } }) =>
          original.payout ? (
            <span className="grid justify-items-end">
              <Money cents={original.payout.paidCents} />
              <span className="text-xs text-muted">on {formatDate(original.payout.paidOn)}</span>
            </span>
          ) : (
            <Tag>Not paid</Tag>
          ),
      },
      {
        id: 'variance',
        header: 'Variance',
        accessorFn: (row) => row.varianceCents ?? 0,
        meta: { numeric: true },
        cell: ({ row: { original } }) =>
          original.varianceCents === null ? (
            <span className="text-muted">—</span>
          ) : (
            <Money cents={original.varianceCents} warnPositive />
          ),
      },
      ...(canPay
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original } }: { row: { original: PayoutRow } }) => (
                <div className="flex justify-end">
                  {original.payout ? (
                    <Button
                      variant="quiet"
                      className="h-8 px-2.5 text-xs"
                      onClick={() => setUnmarking(original)}
                    >
                      Unmark
                    </Button>
                  ) : (
                    <Button
                      variant="quiet"
                      className="h-8 px-2.5 text-xs"
                      disabled={!isClosed}
                      title={isClosed ? undefined : 'Close the month first'}
                      onClick={() => setPaying(original)}
                    >
                      Mark paid
                    </Button>
                  )}
                </div>
              ),
            } satisfies ColumnDef<PayoutRow>,
          ]
        : []),
    ],
    [canPay, isClosed],
  );
  return (
    <>
      <DataTable
        fillHeight
        segments={segments}
        title={`Agent payouts for ${formatMonth(month)}`}
        subtitle={
          isClosed
            ? 'What each agent is owed for the month, and what was paid.'
            : 'Close the month to mark agents paid. Amounts can still change while it is open.'
        }
        label={`Agent payouts for ${formatMonth(month)}`}
        gridId="commission-payouts"
        query={{
          data: query.data && { items: query.data.items },
          error: query.error,
          isPending: query.isPending,
          isPlaceholderData: query.isPlaceholderData,
          isFetching: query.isFetching,
          refetch: () => Promise.all([query.refetch(), refetchMonth()]),
        }}
        columns={columns}
        getRowId={(row) => row.agent.id}
        empty={<Empty illustration="no-data" title="No agent pay this month" />}
      />
      {paying && <MarkPaidDialog month={month} row={paying} onClose={() => setPaying(null)} />}
      {unmarking?.payout && (
        <UnmarkDialog month={month} row={unmarking} onClose={() => setUnmarking(null)} />
      )}
    </>
  );
}

const PAYOUT_REFRESH = [api.commission.payouts.tag, api.agentPay.summary.tag] as const;

const markPaidForm = z.object({
  amount: moneyField,
  paidOn: z.iso.date('Pick the day it was paid.'),
  method: optionalText(100),
  reference: optionalText(200),
  note: optionalText(1000),
});
const MARK_PAID_FIELDS = {
  paidCents: 'amount',
  paidOn: 'paidOn',
  method: 'method',
  reference: 'reference',
  note: 'note',
} as const;

function MarkPaidDialog({
  month,
  row,
  onClose,
}: {
  month: string;
  row: PayoutRow;
  onClose: () => void;
}) {
  const { today } = useSession();
  const { register, handleSubmit, setError, formState } = useDialogForm(markPaidForm, {
    amount: (Math.max(row.owedCents, 0) / 100).toFixed(2),
    paidOn: today,
    method: '',
    reference: '',
    note: '',
  });
  const { errors } = formState;
  const action = useAction(api.commission.markPaid, PAYOUT_REFRESH, () => {
    toast.success(`${row.agent.name} marked paid for ${formatMonth(month)}`);
    onClose();
  });
  const submit = handleSubmit(({ amount, ...values }) =>
    action.mutate(
      { request: { body: { ...values, agentId: row.agent.id, month, paidCents: amount } } },
      { onError: (error) => showServerIssues(error, setError, MARK_PAID_FIELDS) },
    ),
  );
  return (
    <Dialog
      title={`Mark ${row.agent.name} paid for ${formatMonth(month)}`}
      description={`Owed: ${formatMoney(row.owedCents)}. A snapshot of the month's lines is kept with the payout.`}
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          label="Amount paid"
          inputMode="decimal"
          hint={MONEY_HINT}
          error={errors.amount?.message}
          {...register('amount')}
        />
        <TextField
          label="Paid on"
          type="date"
          max={today}
          error={errors.paidOn?.message}
          {...register('paidOn')}
        />
        <TextField
          label="Method"
          maxLength={100}
          hint="For example e-transfer or cheque."
          error={errors.method?.message}
          {...register('method')}
        />
        <TextField
          label="Reference"
          maxLength={200}
          error={errors.reference?.message}
          {...register('reference')}
        />
        <TextArea
          label="Note"
          maxLength={1000}
          error={errors.note?.message}
          {...register('note')}
        />
        <ErrorNotice error={formLevelError(action.error, MARK_PAID_FIELDS)} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          Mark paid
        </Button>
      </form>
    </Dialog>
  );
}

const unmarkForm = z.object({ reason: requiredText(1000, 'Say why the payout is unmarked.') });

function UnmarkDialog({
  month,
  row,
  onClose,
}: {
  month: string;
  row: PayoutRow;
  onClose: () => void;
}) {
  const payout = row.payout;
  const { register, handleSubmit, setError, formState } = useDialogForm(unmarkForm, {
    reason: '',
  });
  const action = useAction(api.commission.unmarkPaid, PAYOUT_REFRESH, () => {
    toast.success('Payout unmarked');
    onClose();
  });
  if (!payout) return null;
  const submit = handleSubmit((body) =>
    action.mutate(
      { request: { params: { id: payout.id }, body }, version: payout.version },
      { onError: (error) => showServerIssues(error, setError, REASON_FIELDS) },
    ),
  );
  return (
    <Dialog
      title={`Unmark the payout of ${row.agent.name} for ${formatMonth(month)}?`}
      description={`${formatMoney(payout.paidCents)} paid on ${formatDate(payout.paidOn)}. It stops counting in the agent's balance; the record is kept with your reason.`}
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextArea
          label="Why unmark it?"
          maxLength={1000}
          error={formState.errors.reason?.message}
          {...register('reason')}
        />
        <ErrorNotice error={formLevelError(action.error, REASON_FIELDS)} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" variant="primary" pending={action.isPending}>
            Unmark payout
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
