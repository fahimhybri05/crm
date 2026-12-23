'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { COMMISSION_MODES } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable, type GridSegmentGroup } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import {
  formLevelError,
  MONEY_HINT,
  moneyField,
  requiredText,
  showServerIssues,
  useDialogForm,
} from '@/lib/forms';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';

type Entry = ResponseOf<typeof api.commission.rateCard>['items'][number];
type Settings = ResponseOf<typeof api.commission.settings>;
type ProductSetting = Settings['products'][number];
type AgentSetting = Settings['agents'][number];
type View = 'rates' | 'products' | 'agents';

const KEYS = ['card', 'view'] as const;
const ANY = 'any';
const REFRESH = [api.commission.setRates.tag, api.agentPay.summary.tag] as const;
const MODE_LABELS: Record<ProductSetting['mode'], string> = {
  own_rate: 'Own rate',
  same_as_product: 'Same as another product',
  flat: 'Flat amount',
  manual: 'Typed on each order line',
};

interface Cell {
  current: Entry | null;
  upcoming: Entry | null;
}
interface Row {
  product: { id: string; name: string; active: boolean };
  cells: Map<string, Cell>;
}

/** The entry in force today and the next one after it, per product and source. */
function cellsOf(entries: readonly Entry[], today: string): Map<string, Map<string, Cell>> {
  const byProduct = new Map<string, Map<string, Cell>>();
  // Entries arrive newest first, so the first one on or before today is the one in force.
  for (const entry of entries) {
    const cells = byProduct.get(entry.productId) ?? new Map<string, Cell>();
    byProduct.set(entry.productId, cells);
    const key = entry.sourceId ?? ANY;
    const cell = cells.get(key) ?? { current: null, upcoming: null };
    cells.set(key, cell);
    if (entry.effectiveFrom > today) cell.upcoming = entry;
    else cell.current ??= entry;
  }
  return byProduct;
}

export function RateCardsPage() {
  const { can, today } = useSession();
  const canSet = can('commission.rates');
  const seesDealer = can('commission.view_dealer');
  const { values, set } = useFilters(KEYS);
  const view: View = values.view === 'products' || values.view === 'agents' ? values.view : 'rates';
  const settings = useApi(api.commission.settings);
  const sources = useApi(api.reference.sources, {}, { staleTime: 5 * 60_000 });
  const policies = useApi(api.policies.list, {}, { staleTime: 5 * 60_000 });
  const tierCount =
    policies.data?.items.find((item) => item.version === policies.data?.currentVersion)?.config
      .commission.tierMinimums.length ?? 1;

  const cardOptions = useMemo<Option[]>(
    () => [
      ...(settings.data?.agents ?? [])
        .filter((agent) => agent.earnsPayout)
        .map((agent) => [`agent:${agent.id}`, `Agent: ${agent.name}`] as const),
      ...(seesDealer
        ? Array.from({ length: tierCount }, (_, index) => {
            const tier = index + 1;
            return [`tier:${tier}`, `Dealer tier ${tier}`] as const;
          })
        : []),
    ],
    [settings.data, seesDealer, tierCount],
  );
  const card = values.card ?? cardOptions[0]?.[0] ?? '';
  const cardName = cardOptions.find(([key]) => key === card)?.[1] ?? 'Rate card';

  const segments: GridSegmentGroup = {
    label: 'Commission settings',
    value: view,
    onChange: (value) => set({ view: value === 'rates' ? '' : value }),
    items: [
      { value: 'rates', label: 'Rates' },
      { value: 'products', label: 'Products' },
      { value: 'agents', label: 'Agents' },
    ],
  };

  return (
    <ViewportPage>
      <div className="grid shrink-0 gap-2">
        <Link
          href="/agent-pay"
          className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-primary"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Agent pay
        </Link>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-0.5">
            <h1>Rate cards</h1>
            <p className="max-w-prose text-xs text-muted">
              What each agent earns, and what the dealer earns at each tier, per unit of a product.
              New rates apply to installs from their date. Lines already written keep their amount
              until their month is recalculated.
            </p>
          </div>
          {view === 'rates' && (
            <SelectField
              compact
              label="Rate card"
              className="w-56 sm:w-64"
              value={card}
              options={cardOptions}
              onChange={(event) => set({ card: event.target.value })}
            />
          )}
        </header>
      </div>
      <Panel flush fillHeight>
        {view === 'rates' &&
          (card ? (
            <RateGrid
              card={card}
              cardName={cardName}
              canSet={canSet}
              today={today}
              products={settings.data?.products ?? []}
              sources={sources.data?.items ?? []}
              segments={segments}
            />
          ) : (
            <Empty
              illustration="no-data"
              title="No rate cards yet"
              description="Mark an agent as earning a payout to give them a rate card."
            />
          ))}
        {view === 'products' && (
          <ProductModes query={settings} canSet={canSet} segments={segments} />
        )}
        {view === 'agents' && <AgentPayouts query={settings} canSet={canSet} segments={segments} />}
      </Panel>
    </ViewportPage>
  );
}

function RateGrid({
  card,
  cardName,
  canSet,
  today,
  products,
  sources,
  segments,
}: {
  card: string;
  cardName: string;
  canSet: boolean;
  today: string;
  products: readonly ProductSetting[];
  sources: readonly { id: string; name: string; active: boolean }[];
  segments: GridSegmentGroup;
}) {
  const query = useApi(api.commission.rateCard, { query: { card } });
  const [target, setTarget] = useState<{ product: Row['product']; sourceId: string | null } | null>(
    null,
  );
  const isAgentCard = card.startsWith('agent:');
  const columnSources = useMemo(
    () => (isAgentCard ? sources.filter((source) => source.active) : []),
    [isAgentCard, sources],
  );

  const rows = useMemo<Row[]>(() => {
    const cells = cellsOf(query.data?.items ?? [], today);
    return products
      .filter((product) => product.active || cells.has(product.id))
      .map((product) => ({
        product: { id: product.id, name: product.name, active: product.active },
        cells: cells.get(product.id) ?? new Map<string, Cell>(),
      }));
  }, [products, query.data, today]);

  const columns = useMemo<ColumnDef<Row>[]>(() => {
    const cellColumn = (key: string, title: string): ColumnDef<Row> => ({
      id: `rate-${key}`,
      header: title,
      enableSorting: false,
      meta: { numeric: true, minWidth: '9rem' },
      cell: ({ row: { original } }) => {
        const cell = original.cells.get(key);
        const content = <RateCell cell={cell} isSourceColumn={key !== ANY} />;
        if (!canSet) return content;
        return (
          <button
            type="button"
            className="w-full rounded-md px-1.5 py-1 text-right hover:bg-black/[0.05] focus-visible:outline-2 dark:hover:bg-white/[0.08]"
            aria-label={`Set the ${title} rate for ${original.product.name}`}
            onClick={() =>
              setTarget({ product: original.product, sourceId: key === ANY ? null : key })
            }
          >
            {content}
          </button>
        );
      },
    });
    return [
      {
        id: 'product',
        header: 'Product',
        accessorFn: (row) => row.product.name,
        meta: { hideable: false, minWidth: '12rem' },
        cell: ({ row: { original } }) => (
          <span className="font-semibold">
            {original.product.name}
            {!original.product.active && (
              <span className="ml-2 font-normal text-muted">(inactive)</span>
            )}
          </span>
        ),
      },
      cellColumn(ANY, isAgentCard ? 'Any source' : 'Rate'),
      ...columnSources.map((source) => cellColumn(source.id, source.name)),
    ];
  }, [canSet, columnSources, isAgentCard]);

  return (
    <>
      <DataTable
        fillHeight
        title={cardName}
        subtitle={
          isAgentCard
            ? 'A source rate wins over the "Any source" rate. Click a rate to change it from a date.'
            : 'What the dealer earns per unit while the month is at this tier.'
        }
        label="Rates by product"
        gridId="rate-cards"
        query={{
          data: query.data && { items: rows },
          error: query.error,
          isPending: query.isPending,
          isPlaceholderData: query.isPlaceholderData,
          isFetching: query.isFetching,
          refetch: query.refetch,
        }}
        segments={segments}
        columns={columns}
        getRowId={(row) => row.product.id}
        empty={
          <Empty illustration="no-data" title="No products yet" description="Add products first." />
        }
      />
      {target && (
        <SetRateDialog
          card={card}
          cardName={cardName}
          product={target.product}
          sourceId={target.sourceId}
          sourceName={sources.find((source) => source.id === target.sourceId)?.name}
          current={rows
            .find((row) => row.product.id === target.product.id)
            ?.cells.get(target.sourceId ?? ANY)}
          onClose={() => setTarget(null)}
        />
      )}
    </>
  );
}

function RateCell({ cell, isSourceColumn }: { cell: Cell | undefined; isSourceColumn: boolean }) {
  const amount = cell?.current?.amountCents ?? null;
  return (
    <span className="grid justify-items-end gap-0.5">
      {amount === null ? (
        <span className="text-muted">{isSourceColumn ? 'Uses any source' : 'No rate'}</span>
      ) : (
        <span className="font-semibold tabular-nums">{formatMoney(amount)}</span>
      )}
      {cell?.upcoming && (
        <span className="text-xs text-warning">
          {cell.upcoming.amountCents === null ? 'Cleared' : formatMoney(cell.upcoming.amountCents)}{' '}
          from {formatDate(cell.upcoming.effectiveFrom)}
        </span>
      )}
    </span>
  );
}

const rateForm = z
  .object({
    clear: z.boolean(),
    amount: z.string(),
    effectiveFrom: z.iso.date('Pick the first day it applies.'),
    reason: requiredText(1000, 'Say why the rate changes.'),
  })
  .transform(({ clear, amount, ...values }, context) => {
    if (clear) return { ...values, amountCents: null };
    const cents = moneyField.safeParse(amount);
    if (!cents.success) {
      context.addIssue({ code: 'custom', path: ['amount'], message: MONEY_HINT });
      return z.NEVER;
    }
    return { ...values, amountCents: cents.data };
  });
const RATE_FIELDS = {
  'rates.0.amountCents': 'amount',
  effectiveFrom: 'effectiveFrom',
  reason: 'reason',
} as const;

function SetRateDialog({
  card,
  cardName,
  product,
  sourceId,
  sourceName,
  current,
  onClose,
}: {
  card: string;
  cardName: string;
  product: Row['product'];
  sourceId: string | null;
  sourceName: string | undefined;
  current: Cell | undefined;
  onClose: () => void;
}) {
  const { today } = useSession();
  const amount = current?.current?.amountCents ?? null;
  const { register, handleSubmit, setError, formState, control } = useDialogForm(rateForm, {
    clear: false,
    amount: amount === null ? '' : (amount / 100).toFixed(2),
    effectiveFrom: today,
    reason: '',
  });
  const { errors } = formState;
  const clear = useWatch({ control, name: 'clear' });
  const action = useAction(api.commission.setRates, REFRESH, () => {
    onClose();
    toast.success('Rate saved');
  });
  const [kind, value] = card.split(':');
  const target =
    kind === 'agent'
      ? { kind: 'agent' as const, agentId: value ?? '' }
      : { kind: 'dealer_tier' as const, tier: Number(value) };
  const submit = handleSubmit(({ amountCents, ...values }) =>
    action.mutate(
      {
        request: {
          body: {
            ...values,
            card: target,
            rates: [{ productId: product.id, sourceId, amountCents }],
          },
        },
      },
      { onError: (error) => showServerIssues(error, setError, RATE_FIELDS) },
    ),
  );

  return (
    <Dialog
      title={`${product.name}${sourceName ? `, ${sourceName}` : ''}`}
      description={`${cardName}. Today: ${amount === null ? 'no rate' : formatMoney(amount)}.`}
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        {!clear && (
          <TextField
            label="Amount per unit"
            inputMode="decimal"
            hint={MONEY_HINT}
            error={errors.amount?.message}
            {...register('amount')}
          />
        )}
        <CheckField
          label={
            sourceId
              ? 'Remove this source rate, so the "Any source" rate applies'
              : 'Remove this rate'
          }
          {...register('clear')}
        />
        <TextField
          label="In force from"
          type="date"
          hint="Installs on or after this date use it. Lines already written keep their amount."
          error={errors.effectiveFrom?.message}
          {...register('effectiveFrom')}
        />
        <TextArea
          label="Reason"
          maxLength={1000}
          error={errors.reason?.message}
          {...register('reason')}
        />
        <ErrorNotice error={formLevelError(action.error, RATE_FIELDS)} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          {clear ? 'Remove rate' : 'Save rate'}
        </Button>
      </form>
    </Dialog>
  );
}

type SettingsQuery = ReturnType<typeof useApi<typeof api.commission.settings>>;

function ProductModes({
  query,
  canSet,
  segments,
}: {
  query: SettingsQuery;
  canSet: boolean;
  segments: GridSegmentGroup;
}) {
  const [target, setTarget] = useState<ProductSetting | null>(null);
  const products = useMemo(() => query.data?.products ?? [], [query.data]);
  const columns = useMemo<ColumnDef<ProductSetting>[]>(
    () => [
      {
        id: 'name',
        header: 'Product',
        accessorFn: (row) => row.name,
        meta: { hideable: false, minWidth: '12rem' },
        cell: ({ row: { original } }) => (
          <span className="font-semibold">
            {original.name}
            {!original.active && <span className="ml-2 font-normal text-muted">(inactive)</span>}
          </span>
        ),
      },
      {
        id: 'mode',
        header: 'Rate comes from',
        accessorFn: (row) => MODE_LABELS[row.mode],
        cell: ({ row: { original } }) =>
          original.mode === 'same_as_product' ? (
            <span>
              Same as{' '}
              <span className="font-semibold">
                {products.find((product) => product.id === original.refProductId)?.name ?? '?'}
              </span>
            </span>
          ) : original.mode === 'flat' ? (
            <span>
              Flat{' '}
              {original.flatAmountCents === null ? (
                <Tag tone="warning">No amount</Tag>
              ) : (
                <span className="font-semibold tabular-nums">
                  {formatMoney(original.flatAmountCents)}
                </span>
              )}{' '}
              unless the card sets one
            </span>
          ) : (
            MODE_LABELS[original.mode]
          ),
      },
      ...(canSet
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original } }: { row: { original: ProductSetting } }) => (
                <div className="flex justify-end">
                  <Button
                    variant="quiet"
                    className="h-8 px-2.5 text-xs"
                    onClick={() => setTarget(original)}
                  >
                    Change
                  </Button>
                </div>
              ),
            } satisfies ColumnDef<ProductSetting>,
          ]
        : []),
    ],
    [canSet, products],
  );
  return (
    <>
      <DataTable
        fillHeight
        title="Products"
        subtitle="How each product finds its rate on every card."
        label="Product commission modes"
        gridId="commission-products"
        query={{ ...query, data: query.data && { items: products } }}
        segments={segments}
        columns={columns}
        getRowId={(row) => row.id}
        empty={<Empty illustration="no-data" title="No products yet" />}
      />
      {target && (
        <ProductModeDialog product={target} products={products} onClose={() => setTarget(null)} />
      )}
    </>
  );
}

const productModeForm = z
  .object({
    mode: z.enum(COMMISSION_MODES),
    refProductId: z.string(),
    flat: z.string().trim(),
  })
  .transform(({ mode, refProductId, flat }, context) => {
    if (mode === 'same_as_product' && !refProductId) {
      context.addIssue({ code: 'custom', path: ['refProductId'], message: 'Pick a product.' });
      return z.NEVER;
    }
    let flatAmountCents: number | null = null;
    if (mode === 'flat' && flat) {
      const cents = moneyField.safeParse(flat);
      if (!cents.success) {
        context.addIssue({ code: 'custom', path: ['flat'], message: MONEY_HINT });
        return z.NEVER;
      }
      flatAmountCents = cents.data;
    }
    return {
      mode,
      refProductId: mode === 'same_as_product' ? refProductId : null,
      flatAmountCents,
    };
  });
const PRODUCT_MODE_FIELDS = {
  mode: 'mode',
  refProductId: 'refProductId',
  flatAmountCents: 'flat',
} as const;

function ProductModeDialog({
  product,
  products,
  onClose,
}: {
  product: ProductSetting;
  products: readonly ProductSetting[];
  onClose: () => void;
}) {
  const { register, handleSubmit, setError, formState, control } = useDialogForm(productModeForm, {
    mode: product.mode,
    refProductId: product.refProductId ?? '',
    flat: product.flatAmountCents === null ? '' : (product.flatAmountCents / 100).toFixed(2),
  });
  const { errors } = formState;
  const mode = useWatch({ control, name: 'mode' });
  const action = useAction(api.commission.setProductMode, [api.commission.settings.tag], () => {
    onClose();
    toast.success('Product saved');
  });
  const targets: Option[] = products
    .filter(
      (other) =>
        other.id !== product.id && other.mode !== 'same_as_product' && other.mode !== 'manual',
    )
    .map((other) => [other.id, other.name] as const);
  const submit = handleSubmit((body) =>
    action.mutate(
      { request: { params: { id: product.id }, body }, version: product.version },
      { onError: (error) => showServerIssues(error, setError, PRODUCT_MODE_FIELDS) },
    ),
  );
  return (
    <Dialog
      title={`How ${product.name} finds its rate`}
      description="Lines already written keep their amount until their month is recalculated."
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <SelectField
          label="Rate comes from"
          options={Object.entries(MODE_LABELS)}
          error={errors.mode?.message}
          {...register('mode')}
        />
        {mode === 'same_as_product' && (
          <SelectField
            label="Product to copy"
            options={targets}
            empty="Pick a product"
            hint="It must use its own rate or a flat amount."
            error={errors.refProductId?.message}
            {...register('refProductId')}
          />
        )}
        {mode === 'flat' && (
          <TextField
            label="Flat amount per unit"
            inputMode="decimal"
            hint="Used when a card has no rate for this product. Leave empty to have none."
            error={errors.flat?.message}
            {...register('flat')}
          />
        )}
        <ErrorNotice error={formLevelError(action.error, PRODUCT_MODE_FIELDS)} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          Save
        </Button>
      </form>
    </Dialog>
  );
}

function AgentPayouts({
  query,
  canSet,
  segments,
}: {
  query: SettingsQuery;
  canSet: boolean;
  segments: GridSegmentGroup;
}) {
  const agents = useMemo(() => query.data?.agents ?? [], [query.data]);
  const action = useAction(api.commission.setAgentPayout, [api.commission.settings.tag], (result) =>
    toast.success(
      agents.find((agent) => agent.id === result.id)?.earnsPayout
        ? 'The agent no longer earns a payout'
        : 'The agent now earns a payout',
    ),
  );
  const columns = useMemo<ColumnDef<AgentSetting>[]>(
    () => [
      {
        id: 'name',
        header: 'Agent',
        accessorFn: (row) => row.name,
        meta: { hideable: false, minWidth: '12rem' },
        cell: ({ row: { original } }) => (
          <span className="font-semibold">
            {original.name}
            {!original.active && <span className="ml-2 font-normal text-muted">(inactive)</span>}
          </span>
        ),
      },
      {
        id: 'earns',
        header: 'Earns a payout',
        accessorFn: (row) => (row.earnsPayout ? 'Yes' : 'No'),
        cell: ({ row: { original } }) =>
          canSet ? (
            <CheckField
              label={<span className="sr-only">{original.name} earns a payout</span>}
              checked={original.earnsPayout}
              disabled={action.isPending}
              onChange={(event) =>
                action.mutate({
                  request: {
                    params: { id: original.id },
                    body: { earnsPayout: event.target.checked },
                  },
                  version: original.version,
                })
              }
            />
          ) : original.earnsPayout ? (
            <Tag tone="good">Yes</Tag>
          ) : (
            <Tag>No</Tag>
          ),
      },
    ],
    [action, canSet],
  );
  return (
    <div className="grid h-full grid-rows-[auto_1fr]">
      <ErrorNotice error={action.error} />
      <DataTable
        fillHeight
        title="Agents"
        subtitle="An agent who earns no payout, such as the dealer's own login, gets dealer lines only."
        label="Agents and payouts"
        gridId="commission-agents"
        query={{ ...query, data: query.data && { items: agents } }}
        segments={segments}
        columns={columns}
        getRowId={(row) => row.id}
        empty={<Empty illustration="no-data" title="No agents yet" />}
      />
    </div>
  );
}
