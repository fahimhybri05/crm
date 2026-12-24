'use client';

import { api, toHttpRequest, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  FileUp,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { ChartColors, ChartOption } from '@/components/chart';
import { DataTable, type GridSegmentGroup } from '@/components/data-table';
import type { FilterChipItem } from '@/components/filter-bar';
import { LazyChart } from '@/components/lazy-chart';
import { COMMISSION_LABELS, LineStatus, serviceLabel } from '@/components/line-status';
import { Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading, Tag } from '@/components/ui/feedback';
import { SelectField, TextField, type Option } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney, formatNumber, formatRate, plural, shiftDate } from '@/lib/format';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { AgingChart, useMissing } from './aging-chart';
import { TodayStrip } from './dashboard-today';

interface ReportFilter {
  from: string;
  to: string;
  agentId?: string;
  sourceId?: string;
}

type SummaryResponse = ResponseOf<typeof api.reports.summary>;
type DailyRow = ResponseOf<typeof api.reports.daily>['items'][number];
type BreakdownRow = ResponseOf<typeof api.reports.breakdown>['items'][number];
type StatusCountRow = ResponseOf<typeof api.reports.statusCounts>['items'][number] & {
  share: number;
};

const FILTERS = ['from', 'to', 'agentId', 'sourceId'] as const;
const uuidSchema = z.uuid();

interface PeriodPreset {
  key: string;
  shortLabel: string;
  label: string;
  from: string;
  to: string;
}

function periodsFor(today: string): readonly PeriodPreset[] {
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const lastOfPrevious = shiftDate(firstOfMonth, -1);
  return [
    { key: 'week', shortLabel: '7D', label: 'Last 7 days', from: shiftDate(today, -6), to: today },
    {
      key: 'month30',
      shortLabel: '30D',
      label: 'Last 30 days',
      from: shiftDate(today, -29),
      to: today,
    },
    {
      key: 'quarter',
      shortLabel: '90D',
      label: 'Last 90 days',
      from: shiftDate(today, -89),
      to: today,
    },
    { key: 'month', shortLabel: 'This month', label: 'This month', from: firstOfMonth, to: today },
    {
      key: 'previous',
      shortLabel: 'Last month',
      label: 'Last month',
      from: `${lastOfPrevious.slice(0, 7)}-01`,
      to: lastOfPrevious,
    },
    {
      key: 'year',
      shortLabel: 'YTD',
      label: 'This year',
      from: `${today.slice(0, 4)}-01-01`,
      to: today,
    },
  ];
}

const lookupLabel = (options: readonly Option[], id: string) =>
  options.find(([value]) => value === id)?.[1] ?? id;

export function Dashboard() {
  const { can, today } = useSession();
  const { values, set } = useFilters(FILTERS);
  const { agents, sources } = useReferenceOptions();
  const periods = periodsFor(today);

  const validFrom = z.iso.date().safeParse(values.from).success ? values.from : undefined;
  const validTo = z.iso.date().safeParse(values.to).success ? values.to : undefined;
  const to = validTo ?? today;
  const from = validFrom && validFrom <= to ? validFrom : shiftDate(to, -89);
  const agentId = uuidSchema.safeParse(values.agentId).success ? values.agentId : undefined;
  const sourceId = uuidSchema.safeParse(values.sourceId).success ? values.sourceId : undefined;

  const queryFilter: ReportFilter = {
    from,
    to,
    ...(agentId && { agentId }),
    ...(sourceId && { sourceId }),
  };

  const activePreset = periods.find((period) => period.from === from && period.to === to);
  const isCustomFilter = Boolean(agentId || sourceId || activePreset?.key !== 'quarter');

  const chips: FilterChipItem[] = [
    ...(agentId
      ? [
          {
            key: 'agentId',
            label: 'Agent',
            value: lookupLabel(agents, agentId),
            onClear: () => set({ agentId: '' }),
          },
        ]
      : []),
    ...(sourceId
      ? [
          {
            key: 'sourceId',
            label: 'Source',
            value: lookupLabel(sources, sourceId),
            onClear: () => set({ sourceId: '' }),
          },
        ]
      : []),
  ];

  const summaryQuery = useApi(api.reports.summary, { query: queryFilter });
  const exportUrl = `/api/v1${
    toHttpRequest(api.reports.exportOrders, {
      query: {
        saleFrom: from,
        saleTo: to,
        ...(agentId && { agentId }),
        ...(sourceId && { sourceId }),
      },
    }).url
  }`;

  return (
    <div className="mx-auto grid max-w-[90rem] gap-5 p-4 md:p-7">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <h1>Dashboard</h1>
          <p className="text-sm text-muted">
            {formatDate(from)} – {formatDate(to)} · {activePreset?.label ?? 'Custom range'}
            {agentId && ` · ${lookupLabel(agents, agentId)}`}
            {sourceId && ` · ${lookupLabel(sources, sourceId)}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {can('reports.export') && (
            <Button asChild variant="secondary">
              <a href={exportUrl} download>
                <Download aria-hidden />
                Export CSV
              </a>
            </Button>
          )}
          {can('imports.upload') && (
            <Button asChild variant="secondary">
              <Link href="/imports">
                <FileUp aria-hidden />
                Import CSV
              </Link>
            </Button>
          )}
          {can('orders.create') && (
            <Button asChild variant="primary">
              <Link href="/orders/new">
                <Plus aria-hidden />
                New order
              </Link>
            </Button>
          )}
        </div>
      </header>

      <TodayStrip />

      <section
        aria-label="Dashboard filters"
        className="glass-panel grid gap-3 rounded-[22px] px-4 py-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Date range presets"
            className="inline-flex flex-wrap items-center gap-0.5 rounded-full border border-black/[0.06] bg-black/[0.055] p-1 dark:border-white/[0.08] dark:bg-white/[0.08]"
          >
            {periods.map((period) => {
              const selected = activePreset?.key === period.key;
              return (
                <button
                  key={period.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => set({ from: period.from, to: period.to })}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-all',
                    selected
                      ? 'bg-surface/95 font-semibold text-ink shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.16] dark:ring-white/[0.12]'
                      : 'text-muted hover:text-ink',
                  )}
                >
                  {period.shortLabel}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <TextField
              compact
              label="From"
              type="date"
              className="w-36 sm:w-40"
              max={to}
              value={from}
              onChange={(event) => event.target.value && set({ from: event.target.value, to })}
            />
            <TextField
              compact
              label="To"
              type="date"
              className="w-36 sm:w-40"
              min={from}
              value={to}
              onChange={(event) => event.target.value && set({ from, to: event.target.value })}
            />
            <SelectField
              compact
              label="Agent"
              empty="All agents"
              className="w-40 sm:w-44"
              options={agents}
              value={agentId ?? ''}
              onChange={(event) => set({ agentId: event.target.value })}
            />
            <SelectField
              compact
              label="Source"
              empty="All sources"
              className="w-40 sm:w-44"
              options={sources}
              value={sourceId ?? ''}
              onChange={(event) => set({ sourceId: event.target.value })}
            />
            {isCustomFilter && (
              <Button
                variant="quiet"
                className="h-9 px-2.5 text-xs"
                onClick={() => set({ from: '', to: '', agentId: '', sourceId: '' })}
              >
                <RotateCcw className="size-3.5" aria-hidden />
                Reset
              </Button>
            )}
          </div>
        </div>

        {chips.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5 border-t pt-2.5"
            aria-label="Active filters"
          >
            <span className="mr-1 text-xs font-medium text-muted">Filtered by:</span>
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onClear}
                aria-label={`Remove ${chip.label}: ${chip.value}`}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/20 bg-selected/75 px-2.5 py-0.5 text-xs font-medium text-ink backdrop-blur-xs transition-colors hover:bg-selected"
              >
                <span className="text-muted">{chip.label}:</span>
                <span className="truncate font-semibold text-primary">{chip.value}</span>
                <X className="size-3 shrink-0 text-muted" aria-hidden />
              </button>
            ))}
          </div>
        )}
      </section>

      <Figures query={summaryQuery} />

      <div className="grid items-stretch gap-5 xl:grid-cols-[1.35fr_1fr]">
        <MoneyOut />
        <OperationsPulse summaryQuery={summaryQuery} filter={queryFilter} />
      </div>

      <Daily filter={queryFilter} />

      <div className="grid items-start gap-5 xl:grid-cols-[1.45fr_1fr]">
        <Breakdown
          filter={queryFilter}
          onFilterSelect={(dimension, id, label) => {
            if (dimension === 'agent') {
              set({ agentId: id });
              toast.success(`Filtered dashboard to agent ${label}`);
            } else if (dimension === 'source') {
              set({ sourceId: id });
              toast.success(`Filtered dashboard to source ${label}`);
            }
          }}
        />
        <StatusBreakdown filter={queryFilter} />
      </div>
    </div>
  );
}

function DeltaBadge({
  current,
  previous,
  invert = false,
}: {
  current: number;
  previous: number;
  invert?: boolean;
}) {
  if (previous <= 0 && current <= 0) return null;
  if (previous <= 0) return <Tag tone="neutral">New</Tag>;
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return <Tag tone="neutral">0%</Tag>;
  const positive = pct > 0;
  const good = invert ? !positive : positive;
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums',
        good ? 'bg-good-wash text-good' : 'bg-critical-wash text-critical',
      )}
    >
      {positive ? `+${pct}%` : `${pct}%`}
    </span>
  );
}

interface SummaryQueryState {
  data: SummaryResponse | undefined;
  error: Error | null;
  isPlaceholderData: boolean;
  refetch: () => unknown;
}

function Figures({ query }: { query: SummaryQueryState }) {
  const { data, error, isPlaceholderData, refetch } = query;
  if (error && !data) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (!data) {
    return (
      <div className="glass-panel grid grid-cols-2 gap-px overflow-hidden rounded-[22px] bg-line/70 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="grid gap-2 bg-surface/75 px-4 py-3.5 md:px-5 md:py-4">
            <div className="h-3.5 w-20 animate-pulse rounded bg-ground" />
            <div className="h-7 w-16 animate-pulse rounded bg-ground" />
            <div className="h-3 w-28 animate-pulse rounded bg-ground" />
          </div>
        ))}
      </div>
    );
  }
  const { current, previous } = data;
  const paidAmount = current.paidAmountCents;
  const attentionCount = current.missing + current.clawedBack;

  return (
    <div className={cn('grid gap-2', isPlaceholderData && 'opacity-70 transition-opacity')}>
      {error && <ErrorNotice error={error} onRetry={() => void refetch()} />}
      <dl
        className={cn(
          'glass-panel grid grid-cols-2 gap-px overflow-hidden rounded-[22px] bg-line/70',
          paidAmount === null ? 'md:grid-cols-5' : 'md:grid-cols-3 xl:grid-cols-6',
        )}
      >
        <div className="grid content-start gap-1 bg-surface/75 px-4 py-3.5 md:px-5 md:py-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span className="size-2 rounded-full bg-service" aria-hidden />
            Orders sold
          </dt>
          <dd className="flex flex-wrap items-baseline gap-2 text-xl font-semibold tracking-tight tabular-nums">
            <span>{formatNumber(current.orders)}</span>
            <DeltaBadge current={current.orders} previous={previous.orders} />
          </dd>
          <dd className="text-xs text-muted">{formatNumber(previous.orders)} prior period</dd>
        </div>

        <div className="grid content-start gap-1 bg-surface/75 px-4 py-3.5 md:px-5 md:py-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span className="size-2 rounded-full bg-primary" aria-hidden />
            Installed
          </dt>
          <dd className="flex flex-wrap items-baseline gap-2 text-xl font-semibold tracking-tight tabular-nums">
            <span>{formatNumber(current.installed)}</span>
            <Tag tone="neutral">{formatRate(current.installRate)}</Tag>
          </dd>
          <dd className="text-xs text-muted">vs {formatRate(previous.installRate)} prior</dd>
        </div>

        <div className="grid content-start gap-1 bg-surface/75 px-4 py-3.5 md:px-5 md:py-4">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span className="size-2 rounded-full bg-commission" aria-hidden />
            Commission paid
          </dt>
          <dd className="flex flex-wrap items-baseline gap-2 text-xl font-semibold tracking-tight tabular-nums">
            <span>{formatNumber(current.paid)}</span>
            <Tag tone="good">{formatRate(current.paidRate)}</Tag>
          </dd>
          <dd className="text-xs text-muted">
            of installed ({formatRate(previous.paidRate)} prior)
          </dd>
        </div>

        {/* The amount is the dealer's commission; it is null for people who may not see it. */}
        {paidAmount !== null && (
          <div className="grid content-start gap-1 bg-surface/75 px-4 py-3.5 md:px-5 md:py-4">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
              <span className="size-2 rounded-full bg-good" aria-hidden />
              Known amount paid
            </dt>
            <dd className="flex flex-wrap items-baseline gap-2 text-xl font-semibold tracking-tight tabular-nums">
              <span>{formatMoney(paidAmount)}</span>
              <DeltaBadge current={paidAmount} previous={previous.paidAmountCents ?? 0} />
            </dd>
            <dd
              className={cn(
                'text-xs',
                current.paidWithoutAmount > 0 ? 'text-warning' : 'text-muted',
              )}
            >
              {current.paidWithoutAmount > 0
                ? `${plural(current.paidWithoutAmount, 'paid order has', 'paid orders have')} no amount`
                : 'All paid orders have an amount'}
            </dd>
          </div>
        )}

        <div className="grid content-start gap-1 bg-surface/75 px-4 py-3.5 md:px-5 md:py-4">
          <dt className="text-xs font-medium text-muted">Missing &amp; clawed back</dt>
          <dd
            className={cn(
              'text-xl font-semibold tracking-tight tabular-nums',
              current.clawedBack > 0
                ? 'text-critical'
                : attentionCount > 0
                  ? 'text-warning'
                  : 'text-good',
            )}
          >
            {formatNumber(attentionCount)}
          </dd>
          <dd className="text-xs text-muted">
            {formatNumber(current.missing)} missing · {formatNumber(current.clawedBack)} clawed back
          </dd>
        </div>

        <div className="grid content-start gap-1 bg-surface/75 px-4 py-3.5 md:px-5 md:py-4">
          <dt className="text-xs font-medium text-muted">Days to install</dt>
          <dd className="text-xl font-semibold tracking-tight tabular-nums">
            {current.medianDaysToInstall === null ? '—' : `${current.medianDaysToInstall}d`}
          </dd>
          <dd className="text-xs text-muted">
            {formatNumber(current.cancelled)} cancelled ({formatNumber(previous.cancelled)} prior)
          </dd>
        </div>
      </dl>
    </div>
  );
}

/** Primary question for operations: which overdue commissions still need follow-up? */
function MoneyOut() {
  const { total, missingTotal, disputedTotal, aged60Plus } = useMissing();
  const accentClass =
    total === undefined ? 'border-l-line' : total > 0 ? 'border-l-commission' : 'border-l-good';

  return (
    <section
      aria-label="Missing commission"
      className={cn(
        'glass-panel grid content-start gap-4 rounded-[22px] border-l-4 p-5 md:p-6',
        accentClass,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1.5">
          {total !== undefined && (
            <div className="flex items-center gap-2">
              <Tag tone={total > 0 ? 'warning' : 'good'}>
                {total > 0 ? 'Commission watch' : 'All caught up'}
              </Tag>
              <span className="text-xs text-muted">All open installed orders</span>
            </div>
          )}
          <p className="text-xl leading-snug font-semibold text-balance md:text-2xl">
            {total === undefined
              ? 'Checking for missing commission…'
              : total === 0
                ? 'Every commission that is due has arrived or is still on time.'
                : `${plural(total, 'order is', 'orders are')} still waiting for overdue commission.`}
          </p>
        </div>
        <Button asChild variant="primary">
          <Link href="/commission">
            <span>Open the commission list</span>
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>

      {total !== undefined && total > 0 && (
        <div className="grid grid-cols-3 gap-2 rounded-xl border bg-surface-subtle/70 px-4 py-2.5 backdrop-blur-xs">
          <div>
            <p className="text-xs text-muted">Missing</p>
            <p className="text-base font-semibold tabular-nums text-warning">
              {formatNumber(missingTotal ?? 0)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted">Disputed</p>
            <p
              className={cn(
                'text-base font-semibold tabular-nums',
                (disputedTotal ?? 0) > 0 ? 'text-critical' : 'text-muted',
              )}
            >
              {formatNumber(disputedTotal ?? 0)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted">60+ days aged</p>
            <p
              className={cn(
                'text-base font-semibold tabular-nums',
                (aged60Plus ?? 0) > 0 ? 'text-critical' : 'text-muted',
              )}
            >
              {formatNumber(aged60Plus ?? 0)}
            </p>
          </div>
        </div>
      )}

      <AgingChart />
    </section>
  );
}

function OperationsPulse({
  summaryQuery,
  filter,
}: {
  summaryQuery: SummaryQueryState;
  filter: ReportFilter;
}) {
  const { can } = useSession();
  const canExceptions = can('exceptions.view');
  const exceptionsQuery = useApi(
    api.exceptions.summary,
    {},
    { enabled: canExceptions, refetchInterval: 60_000 },
  );
  const current = summaryQuery.data?.current;
  const openExceptions =
    exceptionsQuery.data?.items.reduce((sum, item) => sum + item.count, 0) ?? 0;

  const filterParams = new URLSearchParams({
    saleFrom: filter.from,
    saleTo: filter.to,
    ...(filter.agentId && { agentId: filter.agentId }),
    ...(filter.sourceId && { sourceId: filter.sourceId }),
  });

  const ordersCount = current?.orders ?? 0;
  const stages = current
    ? [
        {
          label: 'Sold',
          count: current.orders,
          share: current.orders > 0 ? '100%' : '—',
          widthPct: current.orders > 0 ? 100 : 0,
          barClass: 'bg-service',
        },
        {
          label: 'Installed',
          count: current.installed,
          share: formatRate(current.installRate),
          widthPct: ordersCount > 0 ? Math.min(100, (current.installed / ordersCount) * 100) : 0,
          barClass: 'bg-primary',
        },
        {
          label: 'Commission paid',
          count: current.paid,
          share: `${formatRate(current.paidRate)} of installed`,
          widthPct: ordersCount > 0 ? Math.min(100, (current.paid / ordersCount) * 100) : 0,
          barClass: 'bg-commission',
        },
      ]
    : [];

  return (
    <section
      aria-label="Conversion funnel and exceptions"
      className="glass-panel flex flex-col justify-between gap-4 rounded-[22px] p-5 md:p-6"
    >
      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2>Order-to-payout funnel</h2>
            <p className="text-xs text-muted">Conversion for orders sold in this window</p>
          </div>
          {current && (
            <span className="text-xs font-medium text-muted">
              {plural(current.orders, 'order')}
            </span>
          )}
        </div>

        {!current ? (
          <div className="grid gap-3 py-2">
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="grid gap-1.5">
                <div className="h-3.5 w-32 animate-pulse rounded bg-ground" />
                <div className="h-2.5 w-full animate-pulse rounded-full bg-ground" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid gap-2.5">
            {stages.map((stage) => (
              <div key={stage.label} className="grid gap-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-ink">{stage.label}</span>
                  <span className="tabular-nums text-muted">
                    <strong className="font-semibold text-ink">{formatNumber(stage.count)}</strong>{' '}
                    · {stage.share}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-ground">
                  <div
                    className={cn('h-full rounded-full transition-[width]', stage.barClass)}
                    style={{ width: `${stage.widthPct}%` }}
                  />
                </div>
              </div>
            ))}

            <div className="mt-1 flex flex-wrap gap-2">
              <Link
                href="/commission?view=missing"
                className="inline-flex items-center gap-1.5 rounded-full border bg-surface-subtle px-3 py-1 text-xs font-medium transition-colors hover:bg-ground"
              >
                <span className="text-muted">Missing:</span>
                <span className="font-semibold tabular-nums text-warning">
                  {formatNumber(current.missing)}
                </span>
              </Link>
              <Link
                href="/commission?view=clawed_back"
                className="inline-flex items-center gap-1.5 rounded-full border bg-surface-subtle px-3 py-1 text-xs font-medium transition-colors hover:bg-ground"
              >
                <span className="text-muted">Clawed back:</span>
                <span
                  className={cn(
                    'font-semibold tabular-nums',
                    current.clawedBack > 0 ? 'text-critical' : 'text-ink',
                  )}
                >
                  {formatNumber(current.clawedBack)}
                </span>
              </Link>
              <Link
                href={`/orders?serviceStatus=cancelled&${filterParams.toString()}`}
                className="inline-flex items-center gap-1.5 rounded-full border bg-surface-subtle px-3 py-1 text-xs font-medium transition-colors hover:bg-ground"
              >
                <span className="text-muted">Cancelled:</span>
                <span className="font-semibold tabular-nums text-ink">
                  {formatNumber(current.cancelled)}
                </span>
              </Link>
            </div>
          </div>
        )}
      </div>

      {canExceptions && (
        <div className="grid gap-2.5 border-t pt-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2>Open exceptions</h2>
              {exceptionsQuery.data && (
                <Tag tone={openExceptions > 0 ? 'warning' : 'good'}>
                  {formatNumber(openExceptions)}
                </Tag>
              )}
            </div>
            <Link
              href="/exceptions"
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>Review</span>
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>

          {exceptionsQuery.error ? (
            <ErrorNotice
              error={exceptionsQuery.error}
              onRetry={() => void exceptionsQuery.refetch()}
            />
          ) : !exceptionsQuery.data ? (
            <div className="h-10 animate-pulse rounded-md bg-ground" />
          ) : openExceptions === 0 ? (
            <p className="rounded-md bg-good-wash px-3 py-2 text-xs font-medium text-good">
              All clear — no open exceptions need review.
            </p>
          ) : (
            <ul className="grid gap-1.5">
              {exceptionsQuery.data.items.slice(0, 3).map((item) => (
                <li
                  key={item.ruleCode}
                  className="flex items-center justify-between gap-3 rounded-md border bg-surface-subtle px-3 py-1.5 text-xs"
                >
                  <span className="truncate text-ink">{item.message}</span>
                  <Tag tone="warning">{formatNumber(item.count)}</Tag>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

const dailyColumns: ColumnDef<DailyRow>[] = [
  {
    id: 'date',
    header: 'Date',
    accessorKey: 'date',
    meta: { filterVariant: 'dateRange' },
    cell: ({ row }) => formatDate(row.original.date),
  },
  {
    id: 'sold',
    header: 'Sold',
    accessorKey: 'sold',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.sold),
  },
  {
    id: 'installed',
    header: 'Installed',
    accessorKey: 'installed',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.installed),
  },
];

function Daily({ filter }: { filter: ReportFilter }) {
  const router = useRouter();
  const [showTable, setShowTable] = useState(false);
  const { data, error, isPending, isPlaceholderData, isFetching, refetch } = useApi(
    api.reports.daily,
    { query: filter },
  );
  const option = useCallback(
    (colors: ChartColors): ChartOption => {
      const items = data?.items ?? [];
      const line = (name: string, color: string, values: number[]) => ({
        name,
        type: 'line' as const,
        data: values,
        color,
        smooth: 0.25,
        lineStyle: { width: 2.5 },
        areaStyle: { opacity: 0.1 },
        symbol: 'circle',
        symbolSize: 7,
        showSymbol: items.length === 1,
      });
      return {
        grid: { left: 0, right: 8, top: 40, bottom: 0, containLabel: true },
        legend: { left: 0, top: 0, icon: 'roundRect', textStyle: { color: colors.ink } },
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'line' },
          backgroundColor: colors.surface,
          borderColor: colors.line,
          textStyle: { color: colors.ink },
        },
        xAxis: {
          type: 'category',
          boundaryGap: false,
          data: items.map((item) => formatDate(item.date)),
          axisLine: { lineStyle: { color: colors.line } },
          axisTick: { show: false },
          axisLabel: { color: colors.muted, hideOverlap: true },
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: colors.line, type: 'dashed' } },
          axisLabel: { color: colors.muted },
        },
        series: [
          line(
            'Sold',
            colors.service,
            items.map((item) => item.sold),
          ),
          line(
            'Installed',
            colors.commission,
            items.map((item) => item.installed),
          ),
        ],
      };
    },
    [data],
  );

  const days = useMemo(
    () => data?.items.filter((item) => item.sold + item.installed > 0) ?? [],
    [data],
  );
  const dailySummary = useMemo(() => {
    let totalSold = 0;
    let totalInstalled = 0;
    let peak: DailyRow | undefined;
    for (const day of days) {
      totalSold += day.sold;
      totalInstalled += day.installed;
      if (!peak || day.sold + day.installed > peak.sold + peak.installed) peak = day;
    }
    return { totalSold, totalInstalled, peak };
  }, [days]);

  return (
    <Panel
      title="Orders each day"
      description="Sold and installed orders across the selected period. Click any point to open orders from that day."
      actions={
        days.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border bg-glass-subtle px-3 py-1 text-xs">
              <span className="text-muted">Sold: </span>
              <strong className="font-semibold tabular-nums">
                {formatNumber(dailySummary.totalSold)}
              </strong>
            </span>
            <span className="rounded-full border bg-glass-subtle px-3 py-1 text-xs">
              <span className="text-muted">Installed: </span>
              <strong className="font-semibold tabular-nums">
                {formatNumber(dailySummary.totalInstalled)}
              </strong>
            </span>
            {dailySummary.peak && (
              <span className="hidden rounded-full border bg-glass-subtle px-3 py-1 text-xs sm:inline">
                <span className="text-muted">Peak: </span>
                <strong className="font-semibold">{formatDate(dailySummary.peak.date)}</strong>
              </span>
            )}
            <Button
              variant="secondary"
              className="h-8 px-2.5 text-xs"
              aria-expanded={showTable}
              onClick={() => setShowTable((open) => !open)}
            >
              {showTable ? (
                <ChevronUp className="size-3.5" aria-hidden />
              ) : (
                <ChevronDown className="size-3.5" aria-hidden />
              )}
              <span>{showTable ? 'Hide table' : 'Show table'}</span>
            </Button>
          </div>
        )
      }
    >
      {isPending && !data && <Loading label="Loading daily chart" />}
      <ErrorNotice error={error} onRetry={() => void refetch()} />
      {data && days.length === 0 && (
        <Empty
          illustration="no-chart-data"
          size="compact"
          title="No orders in this period"
          description="Choose other dates or filters to see them."
        />
      )}
      {days.length > 0 && (
        <div className={cn('grid gap-4', isPlaceholderData && 'opacity-70 transition-opacity')}>
          <LazyChart
            label="Orders sold and installed each day"
            option={option}
            onPointClick={({ dataIndex, seriesName }) => {
              const row = data?.items[dataIndex];
              if (!row) return;
              const isInstalled = seriesName === 'Installed';
              const params = new URLSearchParams({
                ...(isInstalled
                  ? { installFrom: row.date, installTo: row.date }
                  : { saleFrom: row.date, saleTo: row.date }),
                ...(filter.agentId && { agentId: filter.agentId }),
                ...(filter.sourceId && { sourceId: filter.sourceId }),
              });
              router.push(`/orders?${params.toString()}`);
            }}
          />
          {showTable && (
            <div className="overflow-hidden rounded-2xl border bg-glass-subtle">
              <DataTable
                label="Orders each day"
                gridId="dashboard-daily"
                query={{
                  data: { items: days },
                  error: null,
                  isPending: false,
                  isPlaceholderData,
                  isFetching,
                  refetch,
                }}
                columns={dailyColumns}
                initialDensity="compact"
                enableColumnSettings={false}
                maxHeight="max-h-72"
                renderFooter={(rows) => (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="font-semibold text-muted">
                      Visible total ({plural(rows.length, 'day')})
                    </span>
                    <div className="flex flex-wrap items-center gap-5 tabular-nums">
                      <span>
                        <span className="text-muted">Sold: </span>
                        <strong className="font-semibold">
                          {formatNumber(rows.reduce((sum, row) => sum + row.sold, 0))}
                        </strong>
                      </span>
                      <span>
                        <span className="text-muted">Installed: </span>
                        <strong className="font-semibold">
                          {formatNumber(rows.reduce((sum, row) => sum + row.installed, 0))}
                        </strong>
                      </span>
                    </div>
                  </div>
                )}
                empty={
                  <Empty
                    illustration="no-filter-results"
                    size="compact"
                    title="No daily activity"
                  />
                }
              />
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

const breakdownColumns: ColumnDef<BreakdownRow>[] = [
  {
    id: 'name',
    header: 'Name',
    accessorKey: 'name',
    meta: { hideable: false, filterVariant: 'text', minWidth: '6.5rem' },
    cell: ({ row }) => (
      <span className="font-medium">
        {row.original.name}
        {row.original.inactive && <span className="ml-2 font-normal text-muted">(inactive)</span>}
      </span>
    ),
  },
  {
    id: 'orders',
    header: 'Sold',
    accessorKey: 'orders',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.orders),
  },
  {
    id: 'installed',
    header: 'Installed',
    accessorKey: 'installed',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.installed),
  },
  {
    id: 'paid',
    header: 'Paid',
    accessorKey: 'paid',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.paid),
  },
  {
    id: 'missing',
    header: 'Missing',
    accessorKey: 'missing',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => (
      <span
        className={cn('tabular-nums', row.original.missing > 0 && 'font-semibold text-warning')}
      >
        {formatNumber(row.original.missing)}
      </span>
    ),
  },
  {
    id: 'clawedBack',
    header: 'Clawed back',
    accessorKey: 'clawedBack',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => (
      <span
        className={cn(
          'tabular-nums',
          row.original.clawedBack > 0 ? 'font-semibold text-critical' : 'text-muted',
        )}
      >
        {formatNumber(row.original.clawedBack)}
      </span>
    ),
  },
  {
    id: 'rate',
    header: 'Paid rate',
    accessorFn: (row) => row.paidRate ?? -1,
    cell: ({ row }) => {
      const { paidRate } = row.original;
      return (
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-line" aria-hidden>
            <span
              className="block h-full rounded-full bg-commission"
              style={{ width: `${(paidRate ?? 0) * 100}%` }}
            />
          </span>
          <span className="tabular-nums">{formatRate(paidRate)}</span>
        </div>
      );
    },
  },
];

const GROUPINGS = [
  ['agent', 'Agents'],
  ['source', 'Sources'],
  ['product', 'Products'],
] as const;

function Breakdown({
  filter,
  onFilterSelect,
}: {
  filter: ReportFilter;
  onFilterSelect: (dimension: 'agent' | 'source', id: string, label: string) => void;
}) {
  const router = useRouter();
  const { agents, sources, products } = useReferenceOptions();
  const [by, setBy] = useState<(typeof GROUPINGS)[number][0]>('agent');
  const query = useApi(api.reports.breakdown, { query: { ...filter, by } });

  const segments: GridSegmentGroup = {
    label: 'Group breakdown',
    value: by,
    onChange: (value) => setBy(value as typeof by),
    items: GROUPINGS.map(([value, label]) => ({ value, label })),
  };

  return (
    <Panel flush>
      <DataTable
        title="Who and what brings paid orders"
        subtitle={
          by === 'product'
            ? 'Click a product to open its matching orders.'
            : `Click ${by === 'agent' ? 'an agent' : 'a source'} to filter this dashboard.`
        }
        label="Orders by group"
        gridId="dashboard-breakdown"
        initialDensity="compact"
        maxHeight="max-h-[28rem]"
        query={query}
        segments={segments}
        columns={breakdownColumns}
        onRowClick={(row) => {
          const target = row.name.trim().toLowerCase();
          if (by === 'agent') {
            const match = agents.find(([, label]) => label.toLowerCase() === target);
            if (match) onFilterSelect('agent', match[0], match[1]);
          } else if (by === 'source') {
            const match = sources.find(([, label]) => label.toLowerCase() === target);
            if (match) onFilterSelect('source', match[0], match[1]);
          } else {
            const match = products.find(([, label]) => label.toLowerCase() === target);
            if (match) {
              const params = new URLSearchParams({
                productId: match[0],
                saleFrom: filter.from,
                saleTo: filter.to,
                ...(filter.agentId && { agentId: filter.agentId }),
                ...(filter.sourceId && { sourceId: filter.sourceId }),
              });
              router.push(`/orders?${params.toString()}`);
            }
          }
        }}
        renderFooter={(rows) => {
          const orders = rows.reduce((sum, row) => sum + row.orders, 0);
          const installed = rows.reduce((sum, row) => sum + row.installed, 0);
          const paid = rows.reduce((sum, row) => sum + row.paid, 0);
          const missing = rows.reduce((sum, row) => sum + row.missing, 0);
          const clawedBack = rows.reduce((sum, row) => sum + row.clawedBack, 0);
          return (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-semibold text-muted">
                Visible total ({formatNumber(rows.length)})
              </span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                <span>
                  <span className="text-muted">Sold: </span>
                  <strong className="font-semibold">{formatNumber(orders)}</strong>
                </span>
                <span>
                  <span className="text-muted">Installed: </span>
                  <strong className="font-semibold">{formatNumber(installed)}</strong>
                </span>
                <span>
                  <span className="text-muted">Paid: </span>
                  <strong className="font-semibold">{formatNumber(paid)}</strong>
                </span>
                {missing > 0 && (
                  <span>
                    <span className="text-muted">Missing: </span>
                    <strong className="font-semibold text-warning">{formatNumber(missing)}</strong>
                  </span>
                )}
                {clawedBack > 0 && (
                  <span>
                    <span className="text-muted">Clawed: </span>
                    <strong className="font-semibold text-critical">
                      {formatNumber(clawedBack)}
                    </strong>
                  </span>
                )}
                <span>
                  <span className="text-muted">Rate: </span>
                  <strong className="font-semibold">
                    {formatRate(installed > 0 ? paid / installed : null)}
                  </strong>
                </span>
              </div>
            </div>
          );
        }}
        empty={
          <Empty illustration="no-filter-results" size="compact" title="No orders in this period" />
        }
      />
    </Panel>
  );
}

const statusCountColumns: ColumnDef<StatusCountRow>[] = [
  {
    id: 'status',
    header: 'Status pair',
    accessorFn: (row) =>
      `${serviceLabel(row.serviceStatus)} / ${COMMISSION_LABELS[row.commissionStatus]}`,
    meta: { hideable: false, filterVariant: 'multiSelect' },
    cell: ({ row: { original } }) => (
      <LineStatus service={original.serviceStatus} commission={original.commissionStatus} />
    ),
  },
  {
    id: 'count',
    header: 'Orders',
    accessorKey: 'count',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => <span className="font-semibold">{formatNumber(row.original.count)}</span>,
  },
  {
    id: 'share',
    header: 'Share',
    accessorKey: 'share',
    meta: { numeric: true },
    cell: ({ row }) => (
      <div className="flex items-center justify-end gap-2">
        <span className="h-1.5 w-14 overflow-hidden rounded-full bg-line" aria-hidden>
          <span
            className="block h-full rounded-full bg-primary"
            style={{ width: `${row.original.share * 100}%` }}
          />
        </span>
        <span className="w-11 text-right tabular-nums">{formatRate(row.original.share)}</span>
      </div>
    ),
  },
];

function StatusBreakdown({ filter }: { filter: ReportFilter }) {
  const router = useRouter();
  const query = useApi(api.reports.statusCounts, { query: filter });
  const rows = useMemo<StatusCountRow[]>(() => {
    const items = query.data?.items ?? [];
    const total = items.reduce((sum, item) => sum + item.count, 0);
    return items.map((item) => ({
      ...item,
      share: total > 0 ? item.count / total : 0,
    }));
  }, [query.data]);

  return (
    <Panel flush>
      <DataTable
        title="Status mix"
        subtitle="Click any status pair to open matching orders."
        label="Orders by status"
        gridId="dashboard-status"
        maxHeight="max-h-[28rem]"
        query={{
          data: query.data ? { items: rows } : undefined,
          error: query.error,
          isPending: query.isPending,
          isPlaceholderData: query.isPlaceholderData,
          isFetching: query.isFetching,
          refetch: query.refetch,
        }}
        columns={statusCountColumns}
        initialDensity="compact"
        enableColumnSettings={false}
        onRowClick={(row) => {
          const params = new URLSearchParams({
            serviceStatus: row.serviceStatus,
            commissionStatus: row.commissionStatus,
            saleFrom: filter.from,
            saleTo: filter.to,
            ...(filter.agentId && { agentId: filter.agentId }),
            ...(filter.sourceId && { sourceId: filter.sourceId }),
          });
          router.push(`/orders?${params.toString()}`);
        }}
        renderFooter={(visible) => (
          <div className="flex items-center justify-between gap-3">
            <span className="font-semibold text-muted">Visible total</span>
            <span className="tabular-nums">
              <strong className="font-semibold">
                {formatNumber(visible.reduce((sum, row) => sum + row.count, 0))}
              </strong>{' '}
              <span className="text-muted">orders</span>
            </span>
          </div>
        )}
        empty={
          <Empty illustration="no-filter-results" size="compact" title="No orders in this period" />
        }
      />
    </Panel>
  );
}
