'use client';

import { api, toHttpRequest, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { Download } from 'lucide-react';
import { DataTable } from '@/components/data-table';
import { Page } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { formatNumber, formatRate, shiftDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';

type MonthlyRow = ResponseOf<typeof api.reports.monthly>['items'][number];
type BreakdownRow = ResponseOf<typeof api.reports.breakdown>['items'][number];
type FunnelRow = ResponseOf<typeof api.reports.leadFunnel>['items'][number];
type ExportQuery = RequestOf<typeof api.reports.exportReport>['query'];
type Breakdown = 'agent' | 'source' | 'product';
type FunnelBy = 'source' | 'service';

const RANGE_KEYS = ['from', 'to', 'by', 'funnel'] as const;
const BREAKDOWNS: readonly [Breakdown, string][] = [
  ['agent', 'Agent'],
  ['source', 'Source'],
  ['product', 'Product'],
];
const FUNNELS: readonly [FunnelBy, string][] = [
  ['source', 'Source'],
  ['service', 'Service'],
];
/** The option the address names, or the first one. */
const pick = <T extends string>(
  options: readonly [T, string][],
  value: string | undefined,
  fallback: T,
): T => options.find(([key]) => key === value)?.[0] ?? fallback;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ORDER_TYPE_LABELS: Readonly<Record<string, string>> = {
  residential: 'Residential',
  business: 'Business',
  mobile: 'Mobile',
  '5g': '5G',
};

/** The sale-date range in the address; by default the last six months up to today. */
function useRange() {
  const { today } = useSession();
  const { values, set } = useFilters(RANGE_KEYS);
  const to = values.to && DATE.test(values.to) ? values.to : today;
  const from =
    values.from && DATE.test(values.from) && values.from <= to
      ? values.from
      : `${shiftDate(`${to.slice(0, 7)}-01`, -150).slice(0, 7)}-01`;
  return {
    from,
    to,
    by: pick(BREAKDOWNS, values.by, 'agent'),
    funnel: pick(FUNNELS, values.funnel, 'source'),
    set,
  };
}

/** Monthly results, cancellation and clawback rates, and the lead funnel (spec §10.2). */
export function ReportsPage() {
  const { can } = useSession();
  const { from, to, by, funnel, set } = useRange();
  const range = { from, to };
  return (
    <Page
      title="Reports"
      about="Orders count by sale date with their status today. Leads count by the day they arrived."
    >
      <div className="grid gap-5">
        <div className="flex flex-wrap items-end gap-3">
          <TextField
            compact
            label="Sold from"
            type="date"
            max={to}
            value={from}
            onChange={(event) => event.target.value && set({ from: event.target.value })}
          />
          <TextField
            compact
            label="Sold to"
            type="date"
            min={from}
            value={to}
            onChange={(event) => event.target.value && set({ to: event.target.value })}
          />
        </div>
        <MonthlyReport range={range} />
        <BreakdownReport range={range} by={by} onBy={(value) => set({ by: value })} />
        {can('leads.view') && (
          <LeadFunnelReport range={range} by={funnel} onBy={(value) => set({ funnel: value })} />
        )}
      </div>
    </Page>
  );
}

interface Range {
  from: string;
  to: string;
}

/** CSV and Excel downloads of one report, for users who may export. */
function Downloads({ label, query }: { label: string; query: ExportQuery }) {
  const { can } = useSession();
  if (!can('reports.export')) return null;
  const href = (endpoint: typeof api.reports.exportReport | typeof api.reports.exportReportXlsx) =>
    `/api/v1${toHttpRequest(endpoint, { query }).url}`;
  return (
    <div className="flex gap-2">
      <Button asChild variant="secondary">
        <a
          href={href(api.reports.exportReport)}
          download
          aria-label={`Download the ${label} as CSV`}
        >
          <Download aria-hidden />
          CSV
        </a>
      </Button>
      <Button asChild variant="secondary">
        <a
          href={href(api.reports.exportReportXlsx)}
          download
          aria-label={`Download the ${label} as Excel`}
        >
          <Download aria-hidden />
          Excel
        </a>
      </Button>
    </div>
  );
}

/** Keys of a row whose values are of type V. */
type KeysOf<Row, V> = { [K in keyof Row]: Row[K] extends V ? K : never }[keyof Row] & string;

const count = <Row,>(id: KeysOf<Row, number>, header: string): ColumnDef<Row> => ({
  id,
  header,
  accessorFn: (row) => row[id],
  meta: { numeric: true, filterVariant: 'number' },
  cell: ({ row }) => {
    const value: unknown = row.original[id];
    return typeof value === 'number' ? formatNumber(value) : '';
  },
});
const rate = <Row,>(id: KeysOf<Row, number | null>, header: string): ColumnDef<Row> => ({
  id,
  header,
  accessorFn: (row) => row[id],
  meta: { numeric: true },
  cell: ({ row }) => {
    const value: unknown = row.original[id];
    return formatRate(typeof value === 'number' ? value : null);
  },
});

const monthlyColumns: ColumnDef<MonthlyRow>[] = [
  { id: 'month', header: 'Month', accessorKey: 'month', meta: { hideable: false } },
  {
    id: 'orderType',
    header: 'Order type',
    accessorFn: (row) => (row.orderType ? ORDER_TYPE_LABELS[row.orderType] : 'Not set'),
  },
  count('orders', 'Sold'),
  count('installed', 'Installed'),
  count('cancelled', 'Cancelled'),
  rate('installRate', 'Conversion'),
];

function MonthlyReport({ range }: { range: Range }) {
  const query = useApi(api.reports.monthly, { query: range });
  return (
    <DataTable
      title="Monthly summary by order type"
      subtitle="Conversion is installed orders divided by orders sold."
      label="Monthly summary by order type"
      gridId="reports-monthly"
      initialDensity="compact"
      query={query}
      columns={monthlyColumns}
      empty={<Empty title="No orders sold in this period" />}
      getRowId={(row) => `${row.month}-${row.orderType ?? 'none'}`}
      toolbarExtra={<Downloads label="monthly summary" query={{ ...range, report: 'monthly' }} />}
    />
  );
}

const breakdownColumns: ColumnDef<BreakdownRow>[] = [
  {
    id: 'name',
    header: 'Name',
    accessorKey: 'name',
    meta: { hideable: false, filterVariant: 'text' },
    cell: ({ row }) => (
      <span className="font-medium">
        {row.original.name}
        {row.original.inactive && <span className="ml-2 font-normal text-muted">(inactive)</span>}
      </span>
    ),
  },
  count('orders', 'Sold'),
  count('installed', 'Installed'),
  count('cancelled', 'Cancelled'),
  count('clawedBack', 'Clawed back'),
  rate('cancelRate', 'Cancel rate'),
  rate('clawbackRate', 'Clawback rate'),
  rate('paidRate', 'Paid rate'),
];

function BreakdownReport({
  range,
  by,
  onBy,
}: {
  range: Range;
  by: Breakdown;
  onBy: (value: Breakdown) => void;
}) {
  const query = useApi(api.reports.breakdown, { query: { ...range, by } });
  return (
    <DataTable
      title="Cancellations and clawbacks"
      subtitle="Cancel rate divides cancelled orders by orders sold; clawback rate divides installed orders whose commission was taken back by installed orders."
      label="Cancellation and clawback rates"
      gridId="reports-breakdown"
      initialDensity="compact"
      query={query}
      columns={breakdownColumns}
      empty={<Empty title="No orders sold in this period" />}
      toolbarExtra={
        <div className="flex flex-wrap items-end gap-2">
          <SelectField
            compact
            label="By"
            options={BREAKDOWNS}
            value={by}
            onChange={(event) => onBy(pick(BREAKDOWNS, event.target.value, by))}
          />
          <Downloads
            label="cancellations and clawbacks"
            query={{ ...range, report: 'breakdown', by }}
          />
        </div>
      }
    />
  );
}

const funnelColumns: ColumnDef<FunnelRow>[] = [
  { id: 'name', header: 'Name', accessorKey: 'name', meta: { hideable: false } },
  count('leads', 'Leads'),
  count('contacted', 'Contacted'),
  count('converted', 'Converted'),
  rate('contactRate', 'Contact rate'),
  rate('conversionRate', 'Conversion rate'),
];

function LeadFunnelReport({
  range,
  by,
  onBy,
}: {
  range: Range;
  by: FunnelBy;
  onBy: (value: FunnelBy) => void;
}) {
  const query = useApi(api.reports.leadFunnel, { query: { ...range, by } });
  return (
    <DataTable
      title="Lead funnel"
      subtitle="Leads that arrived in the period. Contacted means the lead is being worked or was converted; converted means it became an order that still exists."
      label="Lead funnel"
      gridId="reports-lead-funnel"
      initialDensity="compact"
      query={query}
      columns={funnelColumns}
      empty={<Empty title="No leads arrived in this period" />}
      getRowId={(row) => row.name}
      toolbarExtra={
        <div className="flex flex-wrap items-end gap-2">
          <SelectField
            compact
            label="By"
            options={FUNNELS}
            value={by}
            onChange={(event) => onBy(pick(FUNNELS, event.target.value, by))}
          />
          <Downloads label="lead funnel" query={{ ...range, report: 'lead-funnel', by }} />
        </div>
      }
    />
  );
}
