'use client';

import {
  flexRender,
  getCoreRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnOrderState,
  type ColumnSizingState,
  type FilterFn,
  type SortingState,
  type Updater,
  type VisibilityState,
} from '@tanstack/react-table';
import {
  LoaderCircle,
  RefreshCw,
  Rows3,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Popover } from 'radix-ui';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type UIEvent,
} from 'react';
import type { FilterChipItem } from '@/components/filter-bar';
import {
  ColumnHeader,
  type ClientFilterVariant,
  type DateRangeFilterValue,
  type ServerHeaderFilter,
} from '@/components/grid/column-header';
import {
  ColumnSettingsDialog,
  type ColumnSettingItem,
} from '@/components/grid/column-settings-dialog';
import {
  clearGridState,
  computeSchemaHash,
  saveGridState,
  useStoredGridState,
  type PaginationMode,
  type TableDensity,
} from '@/components/grid/grid-state';
import { GridSkeletonOverlay } from '@/components/grid/skeleton-overlay';
import type { InfiniteScrollControl } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import type { Pages } from '@/lib/use-filters';
import { Button } from './ui/button';
import { Empty, ErrorNotice, IllustratedMessage } from './ui/feedback';
import { SelectField, type Option } from './ui/field';

export type { TableDensity, ServerHeaderFilter };

declare module '@tanstack/react-table' {
  // The names of the type parameters must match the library's own declaration.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    numeric?: boolean;
    filterVariant?: ClientFilterVariant;
    filterOptions?: readonly Option[];
    headerFilter?: ServerHeaderFilter;
    hideable?: boolean;
    pinned?: 'right';
    minWidth?: string;
  }
}

export interface ServerSort {
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
}

export interface PageSizeControl {
  value: number;
  options?: readonly number[];
  onChange: (limit: number) => void;
}

export interface GridSegmentGroup {
  label: string;
  value: string;
  items: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}

export interface GridSearchConfig {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  badge?: ReactNode;
}

export interface GridExtraFilters {
  activeCount: number;
  onClear?: () => void;
  render: (close: () => void) => ReactNode;
}

export interface GridSelection<Row> {
  selectedIds: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  isRowSelectable?: (row: Row) => boolean;
  /** Names a row for screen readers, for example the customer's name. */
  rowLabel?: (row: Row) => string;
  renderBulkBar: (selectedRows: Row[], clear: () => void) => ReactNode;
}

/** The parts of a query result that the table shows. */
interface TableQuery<Row> {
  data: { items: Row[]; nextCursor?: string | null } | undefined;
  error: Error | null;
  isPending: boolean;
  isPlaceholderData: boolean;
  isFetching?: boolean;
  refetch: () => unknown;
}

interface Props<Row> {
  /** Names the table for screen readers. */
  label: string;
  /** Unique key for persisting column layout & density in localStorage (no PII). */
  gridId?: string;
  title?: ReactNode;
  titleAs?: 'h1' | 'h2';
  subtitle?: ReactNode;
  fillHeight?: boolean;
  query: TableQuery<Row>;
  columns: ColumnDef<Row>[];
  pages?: Pages;
  infinite?: InfiniteScrollControl;
  paginationMode?: PaginationMode;
  onPaginationModeChange?: (mode: PaginationMode) => void;
  scrollResetKey?: string;
  empty: ReactNode;
  showToolbar?: boolean;
  showRowCount?: boolean;
  enableQuickFilter?: boolean;
  quickFilterPlaceholder?: string;
  search?: GridSearchConfig;
  segments?: GridSegmentGroup;
  extraFilters?: GridExtraFilters;
  activeChips?: readonly FilterChipItem[];
  onClearAllFilters?: () => void;
  enableColumnFilters?: boolean;
  enableSorting?: boolean;
  enableColumnSettings?: boolean;
  enableDensity?: boolean;
  enableColumnResize?: boolean;
  initialDensity?: TableDensity;
  serverSort?: ServerSort;
  pageSize?: PageSizeControl;
  toolbarExtra?: ReactNode;
  renderFooter?: (visibleRows: Row[]) => ReactNode;
  selection?: GridSelection<Row>;
  enableKeyboardNav?: boolean;
  maxHeight?: string;
  onRowClick?: (row: Row) => void;
  activeRowId?: string;
  getRowId?: (row: Row) => string;
}

const DENSITY_CELL: Readonly<Record<TableDensity, string>> = {
  compact: 'px-2.5 py-1.5 text-sm',
  comfortable: 'px-3 py-2.5',
  spacious: 'px-4 py-3.5',
};

const DENSITY_LABELS: Readonly<Record<TableDensity, string>> = {
  compact: 'Compact',
  comfortable: 'Comfortable',
  spacious: 'Spacious',
};

const DEFAULT_PAGE_SIZES = [25, 50, 100, 200] as const;

function exactMatch(row: { getValue: (id: string) => unknown }, id: string, value: unknown) {
  if (value === undefined || value === '') return true;
  return String(row.getValue(id) ?? '') === String(value);
}

function multiMatch(row: { getValue: (id: string) => unknown }, id: string, value: unknown) {
  if (!Array.isArray(value) || value.length === 0) return true;
  return value.includes(String(row.getValue(id) ?? ''));
}

function numberMatch(row: { getValue: (id: string) => unknown }, id: string, value: unknown) {
  const target = String(value ?? '').trim();
  if (!target) return true;
  const raw = row.getValue(id);
  const num = Number(target);
  if (!Number.isNaN(num) && typeof raw === 'number') return raw === num;
  return String(raw ?? '').includes(target);
}

function dateRangeMatch(row: { getValue: (id: string) => unknown }, id: string, value: unknown) {
  const range = (value as Partial<DateRangeFilterValue> | undefined) ?? {};
  if (!range.from && !range.to) return true;
  const cellDate = String(row.getValue(id) ?? '').slice(0, 10);
  if (!cellDate) return false;
  if (range.from && cellDate < range.from) return false;
  if (range.to && cellDate > range.to) return false;
  return true;
}

function resolveUpdater<T>(updater: Updater<T>, previous: T): T {
  return typeof updater === 'function' ? (updater as (prev: T) => T)(previous) : updater;
}

function formatClientFilterChip(variant: ClientFilterVariant | undefined, value: unknown): string {
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object' && ('from' in value || 'to' in value)) {
    const range = value as Partial<DateRangeFilterValue>;
    return `${range.from || '…'} to ${range.to || '…'}`;
  }
  return String(value ?? '');
}

/** Shared AG Grid-style DataGrid on TanStack Table v8 with inline header funnels, column settings, and layout persistence. */
export function DataTable<Row>({
  label,
  gridId,
  title,
  titleAs = 'h2',
  subtitle,
  fillHeight = false,
  query,
  columns,
  pages,
  infinite,
  paginationMode = 'pages',
  onPaginationModeChange,
  scrollResetKey,
  empty,
  showToolbar = true,
  showRowCount = true,
  enableQuickFilter = true,
  quickFilterPlaceholder = 'Search in table…',
  search,
  segments,
  extraFilters,
  activeChips = [],
  onClearAllFilters,
  enableColumnFilters = true,
  enableSorting = true,
  enableColumnSettings = true,
  enableDensity = true,
  enableColumnResize = true,
  initialDensity = 'comfortable',
  serverSort,
  pageSize,
  toolbarExtra,
  renderFooter,
  selection,
  enableKeyboardNav,
  maxHeight,
  onRowClick,
  activeRowId,
  getRowId,
}: Props<Row>) {
  const { data, error, isPending, isPlaceholderData, isFetching, refetch } = query;

  const schemaHash = useMemo(
    () => computeSchemaHash(columns.map((col, idx) => col.id ?? String(idx))),
    [columns],
  );
  const stored = useStoredGridState(gridId, schemaHash);

  const resolvedColumns = useMemo<ColumnDef<Row>[]>(() => {
    const mapped = columns.map((column) => {
      if (column.filterFn || column.meta?.headerFilter) return column;
      switch (column.meta?.filterVariant) {
        case 'singleSelect':
          return { ...column, filterFn: exactMatch as FilterFn<Row> };
        case 'multiSelect':
          return { ...column, filterFn: multiMatch as FilterFn<Row> };
        case 'number':
          return { ...column, filterFn: numberMatch as FilterFn<Row> };
        case 'dateRange':
          return { ...column, filterFn: dateRangeMatch as FilterFn<Row> };
        default:
          return column;
      }
    });
    if (!selection || !getRowId) return mapped;

    const selectCol: ColumnDef<Row> = {
      id: '__select__',
      enableSorting: false,
      enableResizing: false,
      meta: { hideable: false },
      header: ({ table: headerTable }) => {
        const selectableIds = headerTable
          .getRowModel()
          .rows.filter((r) => !selection.isRowSelectable || selection.isRowSelectable(r.original))
          .map((r) => getRowId(r.original));
        const allChecked =
          selectableIds.length > 0 && selectableIds.every((id) => selection.selectedIds.has(id));
        const someChecked =
          !allChecked && selectableIds.some((id) => selection.selectedIds.has(id));
        return (
          <div className="flex items-center justify-center">
            <input
              type="checkbox"
              aria-label={`Select all visible ${label}`}
              disabled={selectableIds.length === 0}
              checked={allChecked}
              ref={(el) => {
                if (el) el.indeterminate = someChecked;
              }}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => {
                const nextIds = new Set(selection.selectedIds);
                if (event.target.checked) {
                  for (const id of selectableIds) nextIds.add(id);
                } else {
                  for (const id of selectableIds) nextIds.delete(id);
                }
                selection.onChange(nextIds);
              }}
              className="size-4 accent-primary"
            />
          </div>
        );
      },
      cell: ({ row }) => {
        const id = getRowId(row.original);
        const selectable = !selection.isRowSelectable || selection.isRowSelectable(row.original);
        const checked = selection.selectedIds.has(id);
        // The label fills the cell, so a click near the box ticks it instead of opening the row.
        return (
          <label
            className="-m-1.5 flex min-h-8 cursor-pointer items-center justify-center p-1.5"
            onClick={(event) => event.stopPropagation()}
          >
            <input
              type="checkbox"
              aria-label={`Select ${selection.rowLabel?.(row.original) ?? 'row'}`}
              disabled={!selectable}
              checked={checked}
              onChange={(event) => {
                const nextIds = new Set(selection.selectedIds);
                if (event.target.checked) nextIds.add(id);
                else nextIds.delete(id);
                selection.onChange(nextIds);
              }}
              className="size-4 accent-primary disabled:opacity-35"
            />
          </label>
        );
      },
    };
    return [selectCol, ...mapped];
  }, [columns, getRowId, label, selection]);

  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = useState('');
  const [localOrder, setLocalOrder] = useState<ColumnOrderState>([]);
  const [localVisibility, setLocalVisibility] = useState<VisibilityState>({});
  const [localSizing, setLocalSizing] = useState<ColumnSizingState>({});
  const [localDensity, setLocalDensity] = useState<TableDensity>(initialDensity);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [extraOpen, setExtraOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [scrollResetKey]);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    if (paginationMode !== 'scroll' || !infinite) return;
    if (!infinite.hasNextPage || infinite.isFetchingNextPage || error) return;
    const el = event.currentTarget;
    if (el.scrollTop <= 0) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceToBottom <= 240) {
      void infinite.fetchNextPage();
    }
  };

  const columnOrder = stored?.columnOrder ?? localOrder;
  const columnVisibility = stored?.columnVisibility ?? localVisibility;
  const columnSizing = stored?.columnSizing ?? localSizing;
  const density = stored?.density ?? localDensity;

  const persist = (patch: {
    columnOrder?: ColumnOrderState;
    columnVisibility?: VisibilityState;
    columnSizing?: ColumnSizingState;
    density?: TableDensity;
  }) => {
    saveGridState(gridId, {
      columnSchemaHash: schemaHash,
      columnOrder: patch.columnOrder ?? columnOrder,
      columnVisibility: patch.columnVisibility ?? columnVisibility,
      columnSizing: patch.columnSizing ?? columnSizing,
      density: patch.density ?? density,
    });
  };

  const items = data?.items ?? [];
  const table = useReactTable({
    data: items,
    columns: resolvedColumns,
    state: {
      sorting,
      columnFilters,
      globalFilter,
      columnOrder,
      columnVisibility,
      columnSizing,
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setGlobalFilter,
    onColumnOrderChange: (updater) => {
      const next = resolveUpdater(updater, columnOrder);
      setLocalOrder(next);
      persist({ columnOrder: next });
    },
    onColumnVisibilityChange: (updater) => {
      const next = resolveUpdater(updater, columnVisibility);
      setLocalVisibility(next);
      persist({ columnVisibility: next });
    },
    onColumnSizingChange: (updater) => {
      const next = resolveUpdater(updater, columnSizing);
      setLocalSizing(next);
      persist({ columnSizing: next });
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: enableSorting ? getSortedRowModel() : undefined,
    getFilteredRowModel: getFilteredRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
    manualPagination: true,
    enableSorting,
    enableColumnResizing: enableColumnResize,
    columnResizeMode: 'onChange',
    globalFilterFn: 'includesString',
  });

  const next = data?.nextCursor;
  const rows = table.getRowModel().rows;
  const totalOnPage = items.length;
  const visibleCount = rows.length;
  const hasClientFilters = globalFilter.trim().length > 0 || columnFilters.length > 0;
  const cellClass = DENSITY_CELL[density];

  const settingItems: ColumnSettingItem[] = table
    .getAllLeafColumns()
    .filter(
      (col) =>
        col.id !== '__select__' && col.id !== 'actions' && col.columnDef.meta?.pinned !== 'right',
    )
    .map((col) => ({
      colId: col.id,
      headerName: typeof col.columnDef.header === 'string' ? col.columnDef.header : col.id,
      visible: col.getIsVisible(),
      lockVisible: col.columnDef.meta?.hideable === false,
    }));

  const selectedRows =
    selection && getRowId ? items.filter((item) => selection.selectedIds.has(getRowId(item))) : [];
  const keyboardEnabled = enableKeyboardNav ?? Boolean(onRowClick);
  const clampedFocus =
    !keyboardEnabled || rows.length === 0
      ? -1
      : focusedIndex >= rows.length
        ? rows.length - 1
        : focusedIndex;

  const clientChips: FilterChipItem[] = [
    ...(globalFilter.trim()
      ? [
          {
            key: '__client_global__',
            label: 'Table filter',
            value: globalFilter.trim(),
            onClear: () => setGlobalFilter(''),
          },
        ]
      : []),
    ...columnFilters.flatMap((cf) => {
      const col = table.getColumn(cf.id);
      const headerLabel = typeof col?.columnDef.header === 'string' ? col.columnDef.header : cf.id;
      const text = formatClientFilterChip(col?.columnDef.meta?.filterVariant, cf.value);
      return text
        ? [
            {
              key: `__client_col_${cf.id}`,
              label: headerLabel,
              value: text,
              onClear: () => col?.setFilterValue(undefined),
            },
          ]
        : [];
    }),
  ];

  const combinedChips = [...activeChips, ...clientChips];
  const resetClientFilters = () => {
    setGlobalFilter('');
    setColumnFilters([]);
  };

  const Heading = titleAs === 'h1' ? 'h1' : 'h2';
  const headingClass =
    titleAs === 'h1'
      ? 'text-xl leading-tight font-bold tracking-tight whitespace-nowrap'
      : 'text-base leading-tight font-semibold whitespace-nowrap';

  if (isPending && !data) {
    return (
      <div
        className={cn(
          'relative',
          fillHeight && 'flex h-full min-h-0 flex-1 flex-col overflow-hidden',
        )}
      >
        {showToolbar && (title || segments || search || extraFilters || toolbarExtra) && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-glass-subtle px-4 py-2.5 backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-3">
              {title && (
                <div className="grid gap-0.5">
                  <Heading className={headingClass}>{title}</Heading>
                  {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
                </div>
              )}
              {segments && <SegmentButtons segments={segments} disabled />}
            </div>
            {toolbarExtra && <div className="flex items-center gap-2">{toolbarExtra}</div>}
          </div>
        )}
        <div className={cn(fillHeight && 'min-h-0 flex-1 overflow-auto')}>
          <GridSkeletonOverlay columns={columns.length} label={label} />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div
        className={cn('flex items-center justify-center p-6', fillHeight && 'flex-1 overflow-auto')}
      >
        <IllustratedMessage
          illustration="error"
          title={`Could not load ${label.toLowerCase()}`}
          description={error.message}
          descriptionRole="alert"
          actions={
            <Button variant="primary" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      </div>
    );
  }

  const showToolbarRow =
    showToolbar &&
    (totalOnPage > 0 ||
      combinedChips.length > 0 ||
      Boolean(title) ||
      Boolean(segments) ||
      Boolean(search) ||
      Boolean(serverSort) ||
      Boolean(extraFilters) ||
      Boolean(toolbarExtra));

  return (
    <div
      className={cn(
        'relative',
        fillHeight && 'flex h-full min-h-0 flex-1 flex-col overflow-hidden',
      )}
      aria-busy={isPlaceholderData || Boolean(isFetching)}
    >
      {(isPlaceholderData || isFetching) && (
        <div
          aria-hidden
          className="h-0.5 w-full shrink-0 animate-pulse bg-gradient-to-r from-service via-primary to-commission"
        />
      )}

      {error && data && (
        <div className="shrink-0 border-b p-3">
          <ErrorNotice error={error} onRetry={() => void refetch()} />
        </div>
      )}

      {showToolbarRow && (
        <div className="grid shrink-0 gap-2 border-b bg-glass-subtle px-4 py-2.5 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              {title ? (
                <div className="grid gap-0.5">
                  <div className="flex items-baseline gap-2">
                    <Heading className={headingClass}>{title}</Heading>
                    {showRowCount && (
                      <span className="text-sm font-medium text-muted whitespace-nowrap">
                        (
                        {hasClientFilters
                          ? `${formatNumber(visibleCount)} / ${formatNumber(totalOnPage)}`
                          : formatNumber(totalOnPage)}
                        )
                      </span>
                    )}
                  </div>
                  {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
                </div>
              ) : (
                showRowCount && (
                  <span className="text-xs font-medium text-muted">
                    {hasClientFilters
                      ? `${formatNumber(visibleCount)} of ${formatNumber(totalOnPage)} shown`
                      : `${formatNumber(totalOnPage)} ${totalOnPage === 1 ? 'row' : 'rows'}`}
                  </span>
                )
              )}
              {segments && <SegmentButtons segments={segments} disabled={isPlaceholderData} />}
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              {search ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <SearchInput
                    inputRef={searchInputRef}
                    label={search.label ?? `Search ${label}`}
                    placeholder={search.placeholder ?? 'Search…'}
                    value={search.value}
                    onChange={search.onChange}
                  />
                  {search.badge}
                </div>
              ) : (
                enableQuickFilter && (
                  <SearchInput
                    inputRef={searchInputRef}
                    label={`${label} quick filter`}
                    placeholder={quickFilterPlaceholder}
                    value={globalFilter}
                    onChange={setGlobalFilter}
                  />
                )
              )}

              {serverSort && (
                <SelectField
                  compact
                  label="Sort order"
                  className="w-40"
                  options={serverSort.options}
                  value={serverSort.value}
                  onChange={(event) => serverSort.onChange(event.target.value)}
                />
              )}

              {extraFilters && (
                <Popover.Root open={extraOpen} onOpenChange={setExtraOpen}>
                  <Popover.Trigger asChild>
                    <Button
                      variant={extraFilters.activeCount > 0 ? 'quiet' : 'secondary'}
                      className="h-8 px-2.5 text-xs"
                    >
                      <SlidersHorizontal className="size-3.5" aria-hidden />
                      <span>Filters</span>
                      {extraFilters.activeCount > 0 && (
                        <span className="rounded-full bg-primary px-1.5 py-0.5 text-[11px] leading-none font-semibold text-on-primary">
                          {extraFilters.activeCount}
                        </span>
                      )}
                    </Button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      align="end"
                      sideOffset={6}
                      className="glass-elevated z-50 grid w-[min(26rem,calc(100vw-2rem))] gap-3 rounded-[18px] border p-4"
                    >
                      <div className="flex items-center justify-between border-b pb-2">
                        <span className="text-sm font-semibold">More filters</span>
                        {extraFilters.activeCount > 0 && extraFilters.onClear && (
                          <button
                            type="button"
                            onClick={() => extraFilters.onClear?.()}
                            className="text-xs font-medium text-primary hover:underline"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      {extraFilters.render(() => setExtraOpen(false))}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              )}

              {toolbarExtra}

              {enableDensity && (
                <Button
                  variant="secondary"
                  className="h-8 px-2.5 text-xs"
                  title={`Row density: ${DENSITY_LABELS[density]}`}
                  aria-label={`Row density: ${DENSITY_LABELS[density]}`}
                  onClick={() => {
                    const nextDensity: TableDensity =
                      density === 'comfortable'
                        ? 'compact'
                        : density === 'compact'
                          ? 'spacious'
                          : 'comfortable';
                    setLocalDensity(nextDensity);
                    persist({ density: nextDensity });
                  }}
                >
                  <Rows3 className="size-3.5" aria-hidden />
                  <span className="hidden sm:inline">{DENSITY_LABELS[density]}</span>
                </Button>
              )}

              <Button
                variant="secondary"
                className="h-8 px-2 text-xs"
                aria-label={`Refresh ${label}`}
                title="Refresh"
                onClick={() => void refetch()}
              >
                <RefreshCw className={cn('size-3.5', isFetching && 'animate-spin')} aria-hidden />
              </Button>

              {enableColumnSettings && settingItems.length > 1 && (
                <Button
                  variant="secondary"
                  className="h-8 px-2 text-xs"
                  aria-label="Column Settings"
                  title="Column Settings"
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings className="size-3.5" aria-hidden />
                </Button>
              )}
            </div>
          </div>

          {combinedChips.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-1.5 border-t pt-2"
              aria-label="Active filters"
            >
              <span className="mr-1 text-xs font-medium text-muted">Active:</span>
              {combinedChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.onClear}
                  aria-label={`Remove ${chip.label}: ${chip.value}`}
                  className="inline-flex max-w-full items-center gap-1 rounded-full border bg-selected/60 px-2.5 py-0.5 text-xs font-medium text-ink transition-colors hover:bg-selected"
                >
                  <span className="text-muted">{chip.label}:</span>
                  <span className="truncate font-semibold text-primary">{chip.value}</span>
                  <X className="size-3 shrink-0 text-muted" aria-hidden />
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  resetClientFilters();
                  onClearAllFilters?.();
                }}
                className="ml-1 text-xs font-medium text-primary hover:underline"
              >
                Clear all
              </button>
            </div>
          )}
        </div>
      )}

      <div
        tabIndex={keyboardEnabled ? 0 : undefined}
        onKeyDown={
          keyboardEnabled
            ? (event) => {
                const target = event.target as HTMLElement | null;
                // Keys typed in a control inside a row belong to that control, not to the table.
                if (target?.closest('input, textarea, select, button, a, [contenteditable]'))
                  return;
                if (event.key === '/' && searchInputRef.current) {
                  event.preventDefault();
                  searchInputRef.current.focus();
                  return;
                }
                if (rows.length === 0) return;
                if (event.key === 'j' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  const nextIndex =
                    clampedFocus < 0 ? 0 : Math.min(rows.length - 1, clampedFocus + 1);
                  setFocusedIndex(nextIndex);
                  event.currentTarget
                    .querySelectorAll('tbody tr')
                    .item(nextIndex)
                    ?.scrollIntoView({ block: 'nearest' });
                } else if (event.key === 'k' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  const nextIndex = clampedFocus <= 0 ? 0 : clampedFocus - 1;
                  setFocusedIndex(nextIndex);
                  event.currentTarget
                    .querySelectorAll('tbody tr')
                    .item(nextIndex)
                    ?.scrollIntoView({ block: 'nearest' });
                } else if (event.key === 'Enter' && clampedFocus >= 0 && onRowClick) {
                  const chosen = rows[clampedFocus];
                  if (chosen) {
                    event.preventDefault();
                    onRowClick(chosen.original);
                  }
                }
              }
            : undefined
        }
        className={cn(
          'relative outline-none',
          fillHeight && 'flex min-h-0 flex-1 flex-col overflow-hidden',
        )}
      >
        {totalOnPage === 0 && combinedChips.length === 0 ? (
          <div
            className={cn(
              fillHeight && 'flex min-h-0 flex-1 items-center justify-center overflow-auto',
            )}
          >
            {empty}
          </div>
        ) : (
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className={cn(
              fillHeight
                ? 'min-h-0 flex-1 overflow-auto'
                : cn('overflow-x-auto', maxHeight && `${maxHeight} overflow-y-auto`),
            )}
          >
            <table className="w-full border-collapse" aria-label={label}>
              <thead className="sticky top-0 z-20 bg-glass-strong shadow-[0_1px_0_var(--line)] backdrop-blur-2xl">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id} className="h-10 border-b text-left text-[13px] text-ink">
                    {group.headers.map((header) => {
                      const { id, column } = header;
                      const isSelectCol = id === '__select__';
                      const isPinnedRight =
                        id === 'actions' || column.columnDef.meta?.pinned === 'right';
                      const isNumeric = column.columnDef.meta?.numeric;
                      const sorted = column.getIsSorted();
                      const customWidth = columnSizing[id] !== undefined;
                      return (
                        <th
                          key={id}
                          scope="col"
                          aria-sort={
                            enableSorting && column.getCanSort()
                              ? sorted === 'asc'
                                ? 'ascending'
                                : sorted === 'desc'
                                  ? 'descending'
                                  : 'none'
                              : undefined
                          }
                          style={{
                            ...(customWidth && { width: header.getSize() }),
                            ...(column.columnDef.meta?.minWidth && {
                              minWidth: column.columnDef.meta.minWidth,
                            }),
                          }}
                          className={cn(
                            'relative font-semibold whitespace-nowrap first:pl-5 last:pr-5',
                            'after:absolute after:top-1/4 after:right-0 after:h-1/2 after:w-px after:bg-line last:after:hidden',
                            isSelectCol ? 'w-11 px-2.5' : density === 'compact' ? 'px-2.5' : 'px-3',
                            isNumeric && 'text-right',
                            isPinnedRight &&
                              'sticky right-0 z-30 bg-glass-strong shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)] backdrop-blur-2xl dark:shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.35)]',
                          )}
                        >
                          {isSelectCol ? (
                            flexRender(column.columnDef.header, header.getContext())
                          ) : (
                            <ColumnHeader
                              header={header}
                              enableSorting={enableSorting}
                              enableColumnFilters={enableColumnFilters}
                            />
                          )}
                          {enableColumnResize &&
                            header.column.getCanResize() &&
                            !isPinnedRight &&
                            !isSelectCol && (
                              <div
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={`Resize ${typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id} column`}
                                onMouseDown={header.getResizeHandler()}
                                onTouchStart={header.getResizeHandler()}
                                onDoubleClick={() => header.column.resetSize()}
                                className={cn(
                                  'absolute top-1.5 right-0 bottom-1.5 w-1.5 cursor-col-resize touch-none rounded-full select-none hover:bg-primary/50',
                                  header.column.getIsResizing() && 'bg-primary',
                                )}
                              />
                            )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              {visibleCount > 0 && (
                <tbody>
                  {rows.map((row, rowIndex) => {
                    const isActive = Boolean(
                      activeRowId && getRowId?.(row.original) === activeRowId,
                    );
                    const isKeyFocused = rowIndex === clampedFocus;
                    const isSelected = Boolean(
                      selection && getRowId && selection.selectedIds.has(getRowId(row.original)),
                    );
                    return (
                      <tr
                        key={row.id}
                        onClick={
                          onRowClick
                            ? (event) => {
                                const target = event.target as HTMLElement | null;
                                if (!target || !event.currentTarget.contains(target)) return;
                                if (
                                  target.closest(
                                    'a, button, input, select, textarea, label, [role="button"], [role="option"]',
                                  )
                                ) {
                                  return;
                                }
                                setFocusedIndex(rowIndex);
                                onRowClick(row.original);
                              }
                            : undefined
                        }
                        className={cn(
                          'group border-b transition-colors last:border-0 odd:bg-surface/35 even:bg-surface-subtle/30 hover:bg-primary/[0.07]',
                          onRowClick && 'cursor-pointer',
                          isSelected && 'bg-primary/[0.08]',
                          isActive &&
                            'bg-primary/[0.12] shadow-[inset_3px_0_0_var(--primary)] hover:bg-primary/[0.16]',
                          isKeyFocused && 'ring-2 ring-inset ring-primary/55',
                        )}
                      >
                        {row.getVisibleCells().map(({ id, column, getContext }) => {
                          const isSelectCol = column.id === '__select__';
                          const isPinnedRight =
                            column.id === 'actions' || column.columnDef.meta?.pinned === 'right';
                          return (
                            <td
                              key={id}
                              className={cn(
                                'align-middle first:pl-5 last:pr-5',
                                isSelectCol ? 'w-11 px-2.5' : cellClass,
                                column.columnDef.meta?.numeric && 'text-right',
                                isPinnedRight &&
                                  'sticky right-0 z-10 bg-glass-strong shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)] backdrop-blur-2xl group-hover:bg-selected/95 dark:shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.35)]',
                              )}
                            >
                              {flexRender(column.columnDef.cell, getContext())}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              )}
            </table>
            {totalOnPage === 0 ? (
              <div className="py-4">{empty}</div>
            ) : (
              visibleCount === 0 && (
                <div className="py-4">
                  <Empty
                    illustration="no-filter-results"
                    title="No rows match the table filters"
                    description="Try adjusting or clearing your search or column filters."
                    actions={
                      <Button variant="secondary" onClick={resetClientFilters}>
                        Reset table filters
                      </Button>
                    }
                  />
                </div>
              )
            )}
            {infinite?.isFetchingNextPage && (
              <div className="pointer-events-none sticky bottom-3 z-20 flex justify-center py-1">
                <div className="glass-elevated inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium text-ink">
                  <LoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden />
                  Loading more rows…
                </div>
              </div>
            )}
          </div>
        )}

        {isPlaceholderData && !infinite?.isFetchingNextPage && (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-surface/40 p-4 backdrop-blur-[2px]"
          >
            <div className="glass-elevated inline-flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm font-medium text-ink">
              <LoaderCircle className="size-4 animate-spin text-primary" aria-hidden />
              <span>Loading {label.toLowerCase()}…</span>
            </div>
          </div>
        )}

        {isFetching && !isPlaceholderData && !infinite?.isFetchingNextPage && (
          <div
            role="status"
            className="pointer-events-none absolute inset-x-0 top-12 z-30 flex justify-center"
          >
            <div className="glass-elevated inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium text-ink">
              <LoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden />
              <span>Updating…</span>
            </div>
          </div>
        )}
      </div>

      {selection && selectedRows.length > 0 && (
        <div
          role="region"
          aria-label="Bulk actions"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-primary/10 px-5 py-2.5 backdrop-blur-md dark:bg-primary/15"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-on-primary">
              {formatNumber(selectedRows.length)} selected
            </span>
            {selection.renderBulkBar(selectedRows, () => selection.onChange(new Set()))}
          </div>
          <Button
            variant="quiet"
            className="h-8 px-2.5 text-xs"
            onClick={() => selection.onChange(new Set())}
          >
            Clear
          </Button>
        </div>
      )}

      {renderFooter && visibleCount > 0 && (
        <div className="shrink-0 border-t bg-glass-subtle px-5 py-2 text-xs backdrop-blur-md">
          {renderFooter(table.getRowModel().rows.map((row) => row.original))}
        </div>
      )}

      {(pages && (next || pages.number > 1)) ||
      Boolean(infinite) ||
      Boolean(onPaginationModeChange) ||
      (pageSize && totalOnPage > 0) ? (
        <nav
          aria-label="Pages"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-glass-subtle px-5 py-2.5 backdrop-blur-md"
        >
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
            {paginationMode === 'scroll' && infinite && totalOnPage > 0 && (
              <span className="text-xs font-medium">
                {infinite.isFetchingNextPage
                  ? 'Loading more…'
                  : infinite.hasNextPage
                    ? `Loaded ${formatNumber(totalOnPage)} rows · Scroll for more`
                    : `All ${formatNumber(totalOnPage)} rows loaded`}
              </span>
            )}
            {paginationMode === 'pages' && pages && <span>Page {pages.number}</span>}
            {pageSize && totalOnPage > 0 && (
              <div className="flex items-center gap-1.5">
                <label htmlFor={`page-size-${label}`} className="text-xs text-muted">
                  Rows per page
                </label>
                <select
                  id={`page-size-${label}`}
                  value={pageSize.value}
                  onChange={(event) => pageSize.onChange(Number(event.target.value))}
                  className="h-8 rounded-md border bg-surface px-2 text-xs text-ink"
                >
                  {(pageSize.options ?? DEFAULT_PAGE_SIZES).map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onPaginationModeChange && (
              <div
                role="group"
                aria-label="Pagination mode"
                className="inline-flex rounded-full border border-black/[0.06] bg-black/[0.055] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.08]"
              >
                {(
                  [
                    ['scroll', 'Scroll'],
                    ['pages', 'Pages'],
                  ] as const
                ).map(([mode, text]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={paginationMode === mode}
                    onClick={() => onPaginationModeChange(mode)}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-xs font-medium transition-all',
                      paginationMode === mode
                        ? 'bg-surface/95 font-semibold text-ink shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.16] dark:ring-white/[0.12]'
                        : 'text-muted hover:text-ink',
                    )}
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
            {paginationMode === 'scroll' && infinite?.hasNextPage && (
              <Button
                className="h-8 px-2.5 text-xs"
                pending={infinite.isFetchingNextPage}
                onClick={() => void infinite.fetchNextPage()}
              >
                Load more
              </Button>
            )}
            {paginationMode === 'pages' && pages && (next || pages.number > 1) && (
              <div className="flex items-center gap-2">
                <Button onClick={pages.previous} disabled={pages.number === 1}>
                  Previous
                </Button>
                <Button
                  onClick={() => next && pages.next(next)}
                  disabled={!next || isPlaceholderData}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </nav>
      ) : null}

      <ColumnSettingsDialog
        open={settingsOpen}
        items={settingItems}
        onClose={() => setSettingsOpen(false)}
        onApply={(nextItems) => {
          const tailIds = table
            .getAllLeafColumns()
            .filter((col) => col.id === 'actions' || col.columnDef.meta?.pinned === 'right')
            .map((col) => col.id);
          const nextOrder = [...nextItems.map((item) => item.colId), ...tailIds];
          const nextVisibility: VisibilityState = { ...columnVisibility };
          for (const item of nextItems) {
            nextVisibility[item.colId] = item.visible;
          }
          setLocalOrder(nextOrder);
          setLocalVisibility(nextVisibility);
          persist({ columnOrder: nextOrder, columnVisibility: nextVisibility });
        }}
        onReset={() => {
          clearGridState(gridId);
          setLocalOrder([]);
          setLocalVisibility({});
          setLocalSizing({});
          setLocalDensity(initialDensity);
        }}
      />
    </div>
  );
}

function SearchInput({
  inputRef,
  label,
  placeholder,
  value,
  onChange,
}: {
  inputRef?: RefObject<HTMLInputElement | null>;
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative min-w-44 sm:w-56">
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted"
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-full rounded-full border border-black/[0.06] bg-black/[0.045] pr-7 pl-8 text-sm shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)] transition-all placeholder:text-muted focus:border-primary focus:bg-surface/95 focus:ring-4 focus:ring-primary/20 dark:border-white/[0.08] dark:bg-white/[0.07]"
      />
      {value && (
        <button
          type="button"
          aria-label={`Clear ${label}`}
          onClick={() => onChange('')}
          className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted hover:bg-ground hover:text-ink"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

function SegmentButtons({ segments, disabled }: { segments: GridSegmentGroup; disabled: boolean }) {
  return (
    <div
      role="group"
      aria-label={segments.label}
      className="inline-flex flex-wrap rounded-full border border-black/[0.06] bg-black/[0.055] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.08]"
    >
      {segments.items.map((item) => {
        const active = item.value === segments.value;
        return (
          <button
            key={item.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => segments.onChange(item.value)}
            className={cn(
              'rounded-full px-3 py-1 text-xs font-medium transition-all disabled:opacity-50',
              active
                ? 'bg-surface/95 font-semibold text-ink shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.16] dark:text-ink dark:ring-white/[0.12]'
                : 'text-muted hover:text-ink',
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
