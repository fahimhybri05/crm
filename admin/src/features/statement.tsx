'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { STATEMENT_FIELDS, type StatementField } from '@crm/domain';
import { useMutation } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type ComponentProps } from 'react';
import { toast } from 'sonner';
import { COMMISSION_LABELS } from '@/components/line-status';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Loading, Notice, Tag, type Tone } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { downloadFile, useAction, useApi, usePaginatedApi } from '@/lib/api';
import { formatDate, formatMoney, formatNumber, formatTime, plural } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounce';
import { useSession } from '@/lib/session';
import { formatMonth } from './agent-pay-parts';
import { STATEMENT_STATUS, STATEMENTS_TAG } from './statements';

type Detail = ResponseOf<typeof api.reconciliation.get>;
type Plan = NonNullable<Detail['plan']>;
type Change = ResponseOf<typeof api.reconciliation.planChanges>['items'][number];
type Review = ResponseOf<typeof api.reconciliation.planReviews>['items'][number];
type Missing = ResponseOf<typeof api.reconciliation.planMissing>['items'][number];
type Row = ResponseOf<typeof api.reconciliation.rows>['items'][number];
type OrderRef = NonNullable<Row['order']>;
type Highlight = Row['highlight'];
type PlanView = 'changes' | 'reviews' | 'missing';

const REFRESH = [STATEMENTS_TAG, 'orders'] as const;

const FIELD_LABELS: Readonly<Record<StatementField, string>> = {
  account: 'Account number',
  orderNumber: 'Order number',
  name: 'Customer name',
  phone: 'Phone',
  product: 'Product',
  amount: 'Amount paid',
  memo: 'Memo',
};

const HIGHLIGHTS: Readonly<Record<Highlight, [label: string, tone: Tone]>> = {
  green: ['Account or order number', 'good'],
  amber: ['Phone or by hand', 'warning'],
  red: ['No order', 'critical'],
  ignored: ['Not counted', 'neutral'],
};

const REVIEW_LABELS: Readonly<Record<Review['reason'], string>> = {
  not_installed: 'Paid, but the order is not installed',
  never_paid: 'Clawed back, but never marked paid',
  cancelled_by_provider: 'Cancelled by the provider',
  zero_no_reason: '$0 with no known reason',
  not_allowed: 'The commission status cannot change this way',
};

const orderColumn = <T extends { order: OrderRef }>(): ColumnDef<T> => ({
  id: 'order',
  header: 'Order',
  accessorFn: (item) => orderLabel(item.order),
  meta: { hideable: false, filterVariant: 'text' },
  cell: ({ row }) => <OrderLink order={row.original.order} />,
});

const customerColumn = <T extends { order: OrderRef }>(): ColumnDef<T> => ({
  id: 'customer',
  header: 'Customer',
  accessorFn: (item) => item.order.customerName,
  meta: { filterVariant: 'text' },
});

const orderLabel = (order: OrderRef): string => order.orderNumber ?? order.accountNumber ?? 'Order';

function OrderLink({ order }: { order: OrderRef }) {
  return (
    <Link href={`/orders/${order.id}`} className="font-medium text-primary hover:underline">
      {orderLabel(order)}
    </Link>
  );
}

export function StatementPage({ id }: { id: string }) {
  const { data: item, error, refetch } = useApi(api.reconciliation.get, { params: { id } });
  if (error && !item) {
    return (
      <Page
        title="Commission statement"
        back={{ href: '/commission/statements', label: 'Statements' }}
      >
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  if (!item) return <Loading />;
  const [label, tone] = STATEMENT_STATUS[item.status];
  const isApplied = item.status === 'applied';
  const isPurged = item.purgedAt !== null;
  return (
    <Page
      title={isPurged ? `Statement for ${formatMonth(item.month)}` : item.fileName}
      back={{ href: '/commission/statements', label: 'Statements' }}
      about={
        <span className="flex flex-wrap items-center gap-2">
          <Tag tone={tone}>{label}</Tag>
          <span>
            {formatMonth(item.month)}, from {item.sender}, for {item.provider}
          </span>
          <span>{plural(item.counts.rows, 'row')}</span>
        </span>
      }
      actions={<ReportLink item={item} />}
    >
      {isPurged && (
        <Notice tone="neutral">
          Retention removed the file and the text of its rows on {formatTime(item.purgedAt)}. The
          amounts, matches and what applying did are kept.
        </Notice>
      )}
      {!isApplied && !isPurged && <MappingForm key={`mapping-${item.version}`} item={item} />}
      {item.plan && <PlanPanel item={item} plan={item.plan} />}
      {item.mapping && <Rows key={`rows-${item.version}`} item={item} />}
    </Page>
  );
}

function ReportLink({ item }: { item: Detail }) {
  const { can } = useSession();
  const download = useMutation({
    mutationFn: () =>
      downloadFile(
        api.reconciliation.missingReport,
        { params: { id: item.id } },
        `missing-sales-${item.month}.xlsx`,
      ),
  });
  if (!item.plan || !can('reports.export')) return null;
  return (
    <div className="grid justify-items-end gap-2">
      <Button pending={download.isPending} onClick={() => download.mutate()}>
        <Download aria-hidden />
        Missing sales report
      </Button>
      {download.error && <ErrorNotice error={download.error} onRetry={() => download.mutate()} />}
    </div>
  );
}

/** Which column holds which field, and where the column names are. */
function MappingForm({ item }: { item: Detail }) {
  const width = Math.max(item.header.length, ...item.preview.map((row) => row.length));
  // A saved mapping can name a column this file does not have; it starts empty instead.
  const start = Object.fromEntries(
    Object.entries(item.mapping ?? item.suggestedMapping).filter(
      ([, index]) => index !== undefined && index < width,
    ),
  ) as Partial<Record<StatementField, number>>;
  const [mapping, setMapping] = useState(start);
  const [headerRow, setHeaderRow] = useState(item.headerRow + 1);
  const save = useAction(api.reconciliation.setMapping, [STATEMENTS_TAG], () => {
    toast.success('Columns saved and rows matched');
  });
  const options = Array.from({ length: width }, (_, index) => {
    const name = item.header[index]?.trim();
    return [String(index), name ? `${name} (column ${index + 1})` : `Column ${index + 1}`] as const;
  });
  const hasKey =
    mapping.account !== undefined ||
    mapping.orderNumber !== undefined ||
    mapping.phone !== undefined;
  return (
    <Panel
      title={item.mapping ? 'Columns' : 'Choose the columns'}
      description="Rows are matched on the account number first, then the order number, then the phone. The choice is remembered for the next file from this sender."
    >
      <form
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (mapping.amount === undefined) return;
          save.mutate({
            request: {
              params: { id: item.id },
              body: { headerRow: headerRow - 1, mapping: { ...mapping, amount: mapping.amount } },
            },
            version: item.version,
          });
        }}
      >
        <TextField
          label="Column names are in row"
          type="number"
          min={1}
          required
          className="max-w-48"
          value={Number.isNaN(headerRow) ? '' : headerRow}
          onChange={(event) => setHeaderRow(event.target.valueAsNumber)}
          hint={
            headerRow - 1 === item.headerRow
              ? undefined
              : 'Save to read the column names from this row.'
          }
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STATEMENT_FIELDS.map((field) => (
            <SelectField
              key={field}
              label={FIELD_LABELS[field]}
              options={options}
              empty={field === 'amount' ? undefined : 'Not in the file'}
              required={field === 'amount'}
              value={mapping[field] === undefined ? '' : String(mapping[field])}
              onChange={(event) => {
                const value = event.target.value;
                setMapping({ ...mapping, [field]: value === '' ? undefined : Number(value) });
              }}
            />
          ))}
        </div>
        {!hasKey && (
          <Notice tone="warning">Choose an account number, order number or phone column.</Notice>
        )}
        <Preview item={item} />
        <ErrorNotice error={save.error} />
        <Button
          type="submit"
          variant="primary"
          pending={save.isPending}
          disabled={!hasKey || mapping.amount === undefined}
          className="justify-self-start"
        >
          {item.mapping ? 'Match the rows again' : 'Match the rows'}
        </Button>
      </form>
    </Panel>
  );
}

function Preview({ item }: { item: Detail }) {
  if (item.preview.length === 0) return null;
  const width = Math.max(item.header.length, ...item.preview.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, index) => index);
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="min-w-full text-sm">
        <caption className="sr-only">The first rows of the file</caption>
        <thead className="bg-ground text-left">
          <tr>
            {columns.map((index) => (
              <th key={index} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">
                {item.header[index] || `Column ${index + 1}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {item.preview.map((row, rowIndex) => (
            // The preview never changes order; the row position is its identity.
            <tr key={rowIndex} className="border-t border-line">
              {columns.map((index) => (
                <td key={index} className="whitespace-nowrap px-3 py-1.5">
                  {row[index] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlanPanel({ item, plan }: { item: Detail; plan: Plan }) {
  const { can } = useSession();
  const [view, setView] = useState<PlanView>('changes');
  const [confirming, setConfirming] = useState(false);
  const isApplied = item.status === 'applied';
  const segments = {
    label: 'What the statement says',
    value: view,
    items: [
      { value: 'changes', label: `Changes (${formatNumber(plan.paid + plan.clawedBack)})` },
      { value: 'reviews', label: `To review (${formatNumber(plan.reviews)})` },
      { value: 'missing', label: `Missing (${formatNumber(plan.missing)})` },
    ],
    onChange: (next: string) => setView(next as PlanView),
  };
  return (
    <>
      <Panel
        title={isApplied ? 'What applying did' : 'What applying will do'}
        actions={
          !isApplied &&
          !item.purgedAt &&
          can('commission.reconcile') && (
            <Button variant="primary" onClick={() => setConfirming(true)}>
              Apply to orders
            </Button>
          )
        }
      >
        <ul className="flex flex-wrap gap-x-8 gap-y-2">
          <li>{plural(plan.paid, 'order')} marked paid</li>
          <li>{plural(plan.clawedBack, 'order')} clawed back</li>
          <li>{plural(plan.markMissing, 'order')} marked missing</li>
          <li className={plan.reviews > 0 ? 'font-semibold text-warning' : undefined}>
            {plural(plan.reviews, 'order')} to review
          </li>
          <li>{formatNumber(plan.unchanged)} already up to date</li>
          <li>{plural(plan.zeroLines, 'line')} of $0</li>
          {plan.variances > 0 && (
            <li className="font-semibold text-warning">
              {plural(plan.variances, 'payment')} not the expected amount
            </li>
          )}
          {item.counts.red > 0 && (
            <li className="font-semibold text-critical">
              {plural(item.counts.red, 'row')} without an order
            </li>
          )}
        </ul>
      </Panel>
      <Panel flush>
        {view === 'changes' && <ChangesList item={item} segments={segments} />}
        {view === 'reviews' && <ReviewsList item={item} segments={segments} />}
        {view === 'missing' && <MissingList item={item} segments={segments} />}
      </Panel>
      {confirming && <ApplyDialog item={item} plan={plan} onClose={() => setConfirming(false)} />}
    </>
  );
}

interface PlanListProps {
  item: Detail;
  segments: ComponentProps<typeof DataTable>['segments'];
}

function ChangesList({ item, segments }: PlanListProps) {
  const [limit, setLimit] = useState(50);
  const paged = usePaginatedApi(
    api.reconciliation.planChanges,
    { params: { id: item.id }, query: { limit } },
    { filterKey: `${item.version}:${limit}` },
  );
  return (
    <PlanTable
      paged={paged}
      limit={limit}
      setLimit={setLimit}
      segments={segments}
      label="Orders the statement changes"
      gridId="statement-changes"
      columns={CHANGE_COLUMNS}
      empty="No order changes"
    />
  );
}

function ReviewsList({ item, segments }: PlanListProps) {
  const [limit, setLimit] = useState(50);
  const paged = usePaginatedApi(
    api.reconciliation.planReviews,
    { params: { id: item.id }, query: { limit } },
    { filterKey: `${item.version}:${limit}` },
  );
  return (
    <PlanTable
      paged={paged}
      limit={limit}
      setLimit={setLimit}
      segments={segments}
      label="Orders a person decides on"
      gridId="statement-reviews"
      columns={REVIEW_COLUMNS}
      empty="Nothing to review"
    />
  );
}

function MissingList({ item, segments }: PlanListProps) {
  const [limit, setLimit] = useState(50);
  const paged = usePaginatedApi(
    api.reconciliation.planMissing,
    { params: { id: item.id }, query: { limit } },
    { filterKey: `${item.version}:${limit}` },
  );
  return (
    <PlanTable
      paged={paged}
      limit={limit}
      setLimit={setLimit}
      segments={segments}
      label="Orders installed in the month that the statement leaves out"
      gridId="statement-missing"
      columns={MISSING_COLUMNS}
      empty="No installed order is missing"
    />
  );
}

function PlanTable<T extends { order: OrderRef }>({
  paged,
  limit,
  setLimit,
  segments,
  label,
  gridId,
  columns,
  empty,
}: {
  paged: {
    query: ComponentProps<typeof DataTable<T>>['query'];
    pages: ComponentProps<typeof DataTable<T>>['pages'];
    infinite: ComponentProps<typeof DataTable<T>>['infinite'];
    paginationMode: ComponentProps<typeof DataTable<T>>['paginationMode'];
    setPaginationMode: NonNullable<ComponentProps<typeof DataTable<T>>['onPaginationModeChange']>;
    scrollResetKey: ComponentProps<typeof DataTable<T>>['scrollResetKey'];
  };
  limit: number;
  setLimit: (limit: number) => void;
  segments: PlanListProps['segments'];
  label: string;
  gridId: string;
  columns: ColumnDef<T>[];
  empty: string;
}) {
  return (
    <DataTable
      title="Plan"
      label={label}
      gridId={gridId}
      maxHeight="max-h-[30rem]"
      segments={segments}
      query={paged.query}
      columns={columns}
      pages={paged.pages}
      infinite={paged.infinite}
      paginationMode={paged.paginationMode}
      onPaginationModeChange={paged.setPaginationMode}
      scrollResetKey={paged.scrollResetKey}
      pageSize={{ value: limit, onChange: setLimit }}
      getRowId={(row) => row.order.id}
      empty={<Empty title={empty} />}
    />
  );
}

const CHANGE_COLUMNS: ColumnDef<Change>[] = [
  orderColumn(),
  customerColumn(),
  {
    id: 'to',
    header: 'Becomes',
    accessorFn: (item) => COMMISSION_LABELS[item.to],
    meta: { filterVariant: 'text' },
  },
  {
    id: 'net',
    header: 'Paid',
    accessorFn: (item) => item.netCents,
    meta: { numeric: true },
    cell: ({ row }) => formatMoney(row.original.netCents),
  },
  {
    id: 'expected',
    header: 'Expected',
    accessorFn: (item) => item.expectedCents,
    meta: { numeric: true },
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-2">
        {row.original.expectedCents === null ? '—' : formatMoney(row.original.expectedCents)}
        {row.original.variance && <Tag tone="warning">Differs</Tag>}
      </span>
    ),
  },
];

const REVIEW_COLUMNS: ColumnDef<Review>[] = [
  orderColumn(),
  customerColumn(),
  {
    id: 'reason',
    header: 'Why',
    accessorFn: (item) => REVIEW_LABELS[item.reason],
    meta: { filterVariant: 'text' },
  },
  {
    id: 'net',
    header: 'Statement total',
    accessorFn: (item) => item.netCents,
    meta: { numeric: true },
    cell: ({ row }) => formatMoney(row.original.netCents),
  },
];

const MISSING_COLUMNS: ColumnDef<Missing>[] = [
  orderColumn(),
  customerColumn(),
  {
    id: 'installed',
    header: 'Installed',
    accessorFn: (item) => item.order.installDate,
    cell: ({ row }) => formatDate(row.original.order.installDate),
  },
  {
    id: 'commission',
    header: 'Commission now',
    accessorFn: (item) => COMMISSION_LABELS[item.order.commissionStatus],
    meta: { filterVariant: 'text' },
  },
  {
    id: 'action',
    header: 'On apply',
    accessorFn: (item) => (item.willMarkMissing ? 'Marked missing' : 'No change'),
    meta: { filterVariant: 'text' },
  },
];

function ApplyDialog({ item, plan, onClose }: { item: Detail; plan: Plan; onClose: () => void }) {
  const apply = useAction(api.reconciliation.apply, REFRESH, () => {
    onClose();
    toast.success('Statement applied');
  });
  return (
    <Dialog
      title={`Apply ${item.fileName} to orders?`}
      description={`${plural(plan.paid + plan.clawedBack, 'order')} change commission status and ${plural(plan.markMissing, 'order')} become missing, in one step. Orders to review are not touched. The statement cannot be changed afterwards.`}
      open
      onClose={onClose}
    >
      <div className="grid gap-4">
        <ErrorNotice error={apply.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            pending={apply.isPending}
            onClick={() =>
              apply.mutate({ request: { params: { id: item.id } }, version: item.version })
            }
          >
            Apply to orders
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function Rows({ item }: { item: Detail }) {
  const [highlight, setHighlight] = useState<Highlight | ''>('');
  const [limit, setLimit] = useState(50);
  const [matching, setMatching] = useState<Row | null>(null);
  const paged = usePaginatedApi(
    api.reconciliation.rows,
    { params: { id: item.id }, query: { limit, ...(highlight && { highlight }) } },
    { filterKey: `${highlight}:${limit}` },
  );
  const canMatch = item.status !== 'applied' && item.purgedAt === null;
  const columns = useMemo<ColumnDef<Row>[]>(() => {
    const field = (name: StatementField, header: string): ColumnDef<Row> => ({
      id: name,
      header,
      accessorFn: (row) => {
        const index = item.mapping?.[name];
        return index === undefined ? '' : (row.cells[index] ?? '');
      },
      meta: { filterVariant: 'text' },
    });
    const shown = STATEMENT_FIELDS.filter(
      (name) => name !== 'amount' && item.mapping?.[name] !== undefined,
    );
    return [
      {
        id: 'row',
        header: 'Row',
        accessorKey: 'rowNumber',
        meta: { numeric: true, hideable: false },
      },
      {
        id: 'highlight',
        header: 'Match',
        accessorFn: (row) => HIGHLIGHTS[row.highlight][0],
        meta: { filterVariant: 'text' },
        cell: ({ row }) => {
          const [label, tone] = HIGHLIGHTS[row.original.highlight];
          return <Tag tone={tone}>{label}</Tag>;
        },
      },
      ...shown.map((name) => field(name, FIELD_LABELS[name])),
      {
        id: 'amount',
        header: 'Amount',
        accessorFn: (row) => row.amountCents,
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.amountCents === null ? '—' : formatMoney(row.original.amountCents),
      },
      {
        id: 'order',
        header: 'Order',
        accessorFn: (row) => (row.order ? orderLabel(row.order) : ''),
        meta: { filterVariant: 'text' },
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-2">
            {row.original.order ? <OrderLink order={row.original.order} /> : '—'}
            {canMatch && row.original.highlight !== 'ignored' && (
              <Button
                variant="secondary"
                className="h-7 px-2 text-xs"
                onClick={() => setMatching(row.original)}
              >
                {row.original.order ? 'Change' : 'Match'}
              </Button>
            )}
          </span>
        ),
      },
    ];
  }, [item.mapping, canMatch]);
  return (
    <Panel flush>
      <DataTable
        title="Rows"
        label="Rows of the statement"
        gridId="statement-rows"
        maxHeight="max-h-[34rem]"
        query={paged.query}
        columns={columns}
        pages={paged.pages}
        infinite={paged.infinite}
        paginationMode={paged.paginationMode}
        onPaginationModeChange={paged.setPaginationMode}
        scrollResetKey={paged.scrollResetKey}
        segments={{
          label: 'Match',
          value: highlight,
          items: [
            { value: '', label: 'All' },
            ...(Object.keys(HIGHLIGHTS) as Highlight[]).map((value) => ({
              value,
              label: HIGHLIGHTS[value][0],
            })),
          ],
          onChange: (next) => setHighlight(next as Highlight | ''),
        }}
        pageSize={{ value: limit, onChange: setLimit }}
        empty={<Empty title="No rows here" />}
      />
      {matching && (
        <MatchDialog statementId={item.id} row={matching} onClose={() => setMatching(null)} />
      )}
    </Panel>
  );
}

function MatchDialog({
  statementId,
  row,
  onClose,
}: {
  statementId: string;
  row: Row;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim());
  const found = useApi(
    api.orders.list,
    { query: { search: term, limit: 10 } },
    { enabled: term.length >= 2 },
  );
  const match = useAction(api.reconciliation.matchRow, [STATEMENTS_TAG], () => {
    onClose();
    toast.success('Row matched');
  });
  const choose = (orderId: string | null) =>
    match.mutate({
      request: { params: { id: statementId, rowId: row.id }, body: { orderId } },
      version: row.version,
    });
  return (
    <Dialog
      title={`Match row ${row.rowNumber}`}
      description="Find the order by customer name, account number or order number."
      open
      onClose={onClose}
    >
      <div className="grid gap-4">
        <TextField
          label="Search orders"
          value={search}
          autoFocus
          onChange={(event) => setSearch(event.target.value)}
        />
        {term.length >= 2 && found.isPending && <Loading label="Searching" />}
        {term.length >= 2 && found.data && (
          <ul className="grid max-h-72 gap-1 overflow-y-auto">
            {found.data.items.length === 0 && <li className="text-muted">No order found.</li>}
            {found.data.items.map((order) => (
              <li key={order.id}>
                <button
                  type="button"
                  className="grid w-full gap-0.5 rounded-md px-3 py-2 text-left hover:bg-ground focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => choose(order.id)}
                  disabled={match.isPending}
                >
                  <span className="font-medium">{order.customer.name}</span>
                  <span className="text-sm text-muted">
                    {[
                      order.orderNumber,
                      order.accountNumber,
                      order.status.name,
                      `sold ${formatDate(order.saleDate)}`,
                      order.installDate && `installed ${formatDate(order.installDate)}`,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <ErrorNotice error={found.error} onRetry={() => void found.refetch()} />
        <ErrorNotice error={match.error} />
        <div className="flex justify-end gap-2">
          {row.order && (
            <Button variant="secondary" pending={match.isPending} onClick={() => choose(null)}>
              Clear the match
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
