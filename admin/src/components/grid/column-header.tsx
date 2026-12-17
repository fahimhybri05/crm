'use client';

import { flexRender, type Header } from '@tanstack/react-table';
import { Check, Search, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Option } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { shiftDate } from '@/lib/format';
import { useSession } from '@/lib/session';

export interface DateRangeFilterValue {
  from: string;
  to: string;
}

export type ClientFilterVariant = 'text' | 'number' | 'singleSelect' | 'multiSelect' | 'dateRange';

export type ServerHeaderFilter =
  | {
      type: 'text';
      value: string;
      onChange: (value: string) => void;
      placeholder?: string;
    }
  | {
      type: 'number';
      value: string;
      onChange: (value: string) => void;
      placeholder?: string;
    }
  | {
      type: 'singleSelect';
      value: string;
      options: readonly Option[];
      onChange: (value: string) => void;
      placeholder?: string;
    }
  | {
      type: 'multiSelect';
      values: readonly string[];
      options: readonly Option[];
      onChange: (values: string[]) => void;
      placeholder?: string;
    }
  | {
      type: 'dateRange';
      from: string;
      to: string;
      onChange: (range: DateRangeFilterValue) => void;
    }
  | {
      type: 'custom';
      active: boolean;
      onClear: () => void;
      render: (close: () => void) => ReactNode;
    };

function isClientFilterActive(variant: ClientFilterVariant, value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object' && ('from' in value || 'to' in value)) {
    const range = value as Partial<DateRangeFilterValue>;
    return Boolean(range.from || range.to);
  }
  return variant !== 'multiSelect' || Boolean(value);
}

function isServerFilterActive(filter: ServerHeaderFilter): boolean {
  switch (filter.type) {
    case 'text':
    case 'number':
    case 'singleSelect':
      return Boolean(filter.value);
    case 'multiSelect':
      return filter.values.length > 0;
    case 'dateRange':
      return Boolean(filter.from || filter.to);
    case 'custom':
      return filter.active;
  }
}

export function ColumnHeader<Row>({
  header,
  enableSorting,
  enableColumnFilters,
}: {
  header: Header<Row, unknown>;
  enableSorting: boolean;
  enableColumnFilters: boolean;
}) {
  const { column, getContext } = header;
  const meta = column.columnDef.meta;
  const canSort = enableSorting && column.getCanSort();
  const sorted = column.getIsSorted();
  const isNumeric = Boolean(meta?.numeric);
  const headerLabel =
    typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id;

  const serverFilter = meta?.headerFilter;
  const clientVariant = meta?.filterVariant;
  const hasFilterControl = enableColumnFilters && Boolean(serverFilter || clientVariant);

  const clientValue = column.getFilterValue();
  const active = serverFilter
    ? isServerFilterActive(serverFilter)
    : clientVariant
      ? isClientFilterActive(clientVariant, clientValue)
      : false;

  const [open, setOpen] = useState(false);

  return (
    <div className="flex h-10 min-w-0 items-center gap-1">
      {canSort ? (
        <button
          type="button"
          onClick={(event) => column.getToggleSortingHandler()?.(event)}
          className={cn(
            'inline-flex min-w-0 flex-1 items-center gap-1 rounded px-1 -mx-1 py-1 text-left transition-colors hover:bg-ground hover:text-ink',
            isNumeric && 'justify-end text-right',
            sorted && 'font-semibold text-primary',
          )}
        >
          <span className="truncate">{flexRender(column.columnDef.header, getContext())}</span>
          {sorted === 'asc' ? (
            <span className="shrink-0 text-[11px] leading-none text-primary" aria-hidden>
              ▲
            </span>
          ) : sorted === 'desc' ? (
            <span className="shrink-0 text-[11px] leading-none text-primary" aria-hidden>
              ▼
            </span>
          ) : (
            <span className="shrink-0 text-[11px] leading-none opacity-35" aria-hidden>
              ⇅
            </span>
          )}
        </button>
      ) : (
        <span className={cn('min-w-0 flex-1 truncate', isNumeric && 'text-right')}>
          {flexRender(column.columnDef.header, getContext())}
        </span>
      )}

      {hasFilterControl && (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              aria-label={`Filter ${headerLabel}`}
              title={active ? `Filter active on ${headerLabel}` : `Filter ${headerLabel}`}
              onClick={(event) => event.stopPropagation()}
              className={cn(
                'inline-flex size-5.5 shrink-0 items-center justify-center rounded transition-colors',
                active
                  ? 'bg-primary text-on-primary hover:opacity-90'
                  : 'text-muted hover:bg-ground hover:text-ink',
              )}
            >
              <svg viewBox="0 0 16 16" fill="currentColor" className="size-3" aria-hidden>
                <path d="M1 3h14l-5 6v5l-4-2V9L1 3z" />
              </svg>
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align={isNumeric ? 'end' : 'start'}
              sideOffset={6}
              onClick={(event) => event.stopPropagation()}
              className="z-50 grid min-w-56 max-w-80 gap-2 rounded-lg border bg-raised p-2.5 text-sm text-ink shadow-xl"
            >
              <HeaderFilterBody
                header={header}
                headerLabel={headerLabel}
                serverFilter={serverFilter}
                clientVariant={clientVariant}
                close={() => setOpen(false)}
              />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

function HeaderFilterBody<Row>({
  header,
  headerLabel,
  serverFilter,
  clientVariant,
  close,
}: {
  header: Header<Row, unknown>;
  headerLabel: string;
  serverFilter: ServerHeaderFilter | undefined;
  clientVariant: ClientFilterVariant | undefined;
  close: () => void;
}) {
  const { column } = header;
  const meta = column.columnDef.meta;

  if (serverFilter?.type === 'custom') {
    return (
      <>
        {serverFilter.render(close)}
        <FilterFooter
          disabled={!serverFilter.active}
          onClear={() => {
            serverFilter.onClear();
            close();
          }}
        />
      </>
    );
  }

  if (serverFilter) {
    return <ServerFilterControls filter={serverFilter} headerLabel={headerLabel} close={close} />;
  }

  const filterOptions = meta?.filterOptions;
  const facetedOptions: Option[] = filterOptions
    ? [...filterOptions]
    : Array.from(column.getFacetedUniqueValues().keys())
        .filter((item) => item !== null && item !== undefined && String(item).trim() !== '')
        .map((item) => String(item))
        .sort((a, b) => a.localeCompare(b))
        .map((item) => [item, item] as const);

  const rawValue = column.getFilterValue();

  if (clientVariant === 'singleSelect') {
    const selected = typeof rawValue === 'string' ? rawValue : '';
    return (
      <SingleSelectPopup
        label={headerLabel}
        options={facetedOptions}
        value={selected}
        onChange={(next) => {
          column.setFilterValue(next || undefined);
          close();
        }}
        onClear={() => {
          column.setFilterValue(undefined);
          close();
        }}
      />
    );
  }

  if (clientVariant === 'multiSelect') {
    const selected = Array.isArray(rawValue) ? (rawValue as string[]) : [];
    return (
      <MultiSelectPopup
        label={headerLabel}
        options={facetedOptions}
        values={selected}
        onChange={(next) => column.setFilterValue(next.length > 0 ? next : undefined)}
        onClear={() => {
          column.setFilterValue(undefined);
          close();
        }}
      />
    );
  }

  if (clientVariant === 'dateRange') {
    const current = (rawValue as Partial<DateRangeFilterValue> | undefined) ?? {};
    return (
      <DateRangePopup
        from={current.from ?? ''}
        to={current.to ?? ''}
        onChange={(range) => column.setFilterValue(range.from || range.to ? range : undefined)}
        onClear={() => {
          column.setFilterValue(undefined);
          close();
        }}
      />
    );
  }

  const isNumber = clientVariant === 'number';
  const currentText = typeof rawValue === 'string' ? rawValue : '';
  return (
    <TextPopup
      label={headerLabel}
      isNumber={isNumber}
      value={currentText}
      placeholder={isNumber ? '#' : `Filter ${headerLabel.toLowerCase()}…`}
      debounceMs={0}
      onChange={(next) => column.setFilterValue(next || undefined)}
      onClear={() => {
        column.setFilterValue(undefined);
        close();
      }}
      close={close}
    />
  );
}

function ServerFilterControls({
  filter,
  headerLabel,
  close,
}: {
  filter: Exclude<ServerHeaderFilter, { type: 'custom' }>;
  headerLabel: string;
  close: () => void;
}) {
  switch (filter.type) {
    case 'text':
    case 'number':
      return (
        <TextPopup
          label={headerLabel}
          isNumber={filter.type === 'number'}
          value={filter.value}
          placeholder={
            filter.placeholder ??
            (filter.type === 'number' ? '#' : `Filter ${headerLabel.toLowerCase()}…`)
          }
          debounceMs={250}
          onChange={filter.onChange}
          onClear={() => {
            filter.onChange('');
            close();
          }}
          close={close}
        />
      );
    case 'singleSelect':
      return (
        <SingleSelectPopup
          label={headerLabel}
          options={filter.options}
          value={filter.value}
          onChange={(next) => {
            filter.onChange(next);
            close();
          }}
          onClear={() => {
            filter.onChange('');
            close();
          }}
        />
      );
    case 'multiSelect':
      return (
        <MultiSelectPopup
          label={headerLabel}
          options={filter.options}
          values={filter.values}
          onChange={filter.onChange}
          onClear={() => {
            filter.onChange([]);
            close();
          }}
        />
      );
    case 'dateRange':
      return (
        <DateRangePopup
          from={filter.from}
          to={filter.to}
          onChange={filter.onChange}
          onClear={() => {
            filter.onChange({ from: '', to: '' });
            close();
          }}
        />
      );
  }
}

function TextPopup({
  label,
  isNumber,
  value,
  placeholder,
  debounceMs,
  onChange,
  onClear,
  close,
}: {
  label: string;
  isNumber: boolean;
  value: string;
  placeholder: string;
  debounceMs: number;
  onChange: (value: string) => void;
  onClear: () => void;
  close: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const commit = (next: string) => {
    setDraft(next);
    clearTimeout(timer.current);
    if (debounceMs > 0 && next !== '') {
      timer.current = setTimeout(() => onChange(next), debounceMs);
    } else {
      onChange(next);
    }
  };

  return (
    <>
      <div className="relative">
        <input
          type={isNumber ? 'number' : 'text'}
          autoFocus
          aria-label={`Filter ${label}`}
          placeholder={placeholder}
          value={draft}
          onChange={(event) => commit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              clearTimeout(timer.current);
              onChange(draft);
              close();
            }
          }}
          className={cn(
            'h-8 w-full rounded-md border bg-surface px-2.5 text-sm placeholder:text-muted focus:border-primary',
            isNumber && 'text-right',
            draft && 'pr-7',
          )}
        />
        {draft && (
          <button
            type="button"
            aria-label="Clear input"
            onClick={() => commit('')}
            className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted hover:bg-ground hover:text-ink"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      <FilterFooter disabled={!draft && !value} onClear={onClear} />
    </>
  );
}

function SingleSelectPopup({
  label,
  options,
  value,
  onChange,
  onClear,
}: {
  label: string;
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
}) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const visible = q ? options.filter(([, text]) => text.toLowerCase().includes(q)) : options;

  return (
    <>
      {options.length > 6 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            autoFocus
            aria-label={`Search ${label} options`}
            placeholder="Search options…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-8 w-full rounded-md border bg-surface pr-2 pl-7 text-xs placeholder:text-muted focus:border-primary"
          />
        </div>
      )}
      <div className="grid max-h-56 gap-0.5 overflow-y-auto" role="listbox" aria-label={label}>
        {visible.length === 0 ? (
          <p className="py-3 text-center text-xs text-muted">No matching options</p>
        ) : (
          visible.map(([optValue, text]) => {
            const selected = optValue === value;
            return (
              <button
                key={optValue}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => onChange(selected ? '' : optValue)}
                className={cn(
                  'flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-ground',
                  selected && 'bg-selected font-semibold text-primary',
                )}
              >
                <span className="truncate">{text}</span>
                {selected && <Check className="size-3.5 shrink-0" aria-hidden />}
              </button>
            );
          })
        )}
      </div>
      <FilterFooter disabled={!value} onClear={onClear} />
    </>
  );
}

function MultiSelectPopup({
  label,
  options,
  values,
  onChange,
  onClear,
}: {
  label: string;
  options: readonly Option[];
  values: readonly string[];
  onChange: (values: string[]) => void;
  onClear: () => void;
}) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const visible = q ? options.filter(([, text]) => text.toLowerCase().includes(q)) : options;
  const selectedSet = new Set(values);

  const toggle = (optValue: string) => {
    const next = new Set(selectedSet);
    if (next.has(optValue)) next.delete(optValue);
    else next.add(optValue);
    onChange([...next]);
  };

  return (
    <>
      {options.length > 6 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            autoFocus
            aria-label={`Search ${label} options`}
            placeholder="Search options…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-8 w-full rounded-md border bg-surface pr-2 pl-7 text-xs placeholder:text-muted focus:border-primary"
          />
        </div>
      )}
      <div className="grid max-h-56 gap-0.5 overflow-y-auto">
        {visible.length === 0 ? (
          <p className="py-3 text-center text-xs text-muted">No matching options</p>
        ) : (
          visible.map(([optValue, text]) => (
            <label
              key={optValue}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-ground"
            >
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={selectedSet.has(optValue)}
                onChange={() => toggle(optValue)}
              />
              <span className="truncate">{text}</span>
            </label>
          ))
        )}
      </div>
      <FilterFooter
        disabled={values.length === 0}
        countLabel={values.length > 0 ? `${values.length} selected` : undefined}
        onClear={onClear}
      />
    </>
  );
}

function DateRangePopup({
  from,
  to,
  onChange,
  onClear,
}: {
  from: string;
  to: string;
  onChange: (range: DateRangeFilterValue) => void;
  onClear: () => void;
}) {
  const { today } = useSession();
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const presets = [
    { label: '7d', from: shiftDate(today, -6), to: today },
    { label: '30d', from: shiftDate(today, -29), to: today },
    { label: '90d', from: shiftDate(today, -89), to: today },
    { label: 'Month', from: firstOfMonth, to: today },
  ] as const;

  return (
    <>
      <div className="grid gap-2">
        <label className="grid gap-1 text-xs font-medium text-muted">
          From
          <input
            type="date"
            value={from}
            max={to || undefined}
            onChange={(event) => onChange({ from: event.target.value, to })}
            className="h-8 rounded-md border bg-surface px-2 text-sm text-ink focus:border-primary"
          />
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted">
          To
          <input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(event) => onChange({ from, to: event.target.value })}
            className="h-8 rounded-md border bg-surface px-2 text-sm text-ink focus:border-primary"
          />
        </label>
        <div className="flex flex-wrap gap-1 pt-0.5">
          {presets.map((preset) => {
            const active = from === preset.from && to === preset.to;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => onChange({ from: preset.from, to: preset.to })}
                className={cn(
                  'rounded border px-2 py-0.5 text-xs transition-colors',
                  active
                    ? 'border-primary bg-selected font-semibold text-primary'
                    : 'bg-surface text-muted hover:bg-ground hover:text-ink',
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
      <FilterFooter disabled={!from && !to} onClear={onClear} />
    </>
  );
}

function FilterFooter({
  disabled,
  countLabel,
  onClear,
}: {
  disabled: boolean;
  countLabel?: string;
  onClear: () => void;
}) {
  return (
    <div className="flex items-center justify-between border-t pt-2">
      <span className="text-xs text-muted">{countLabel ?? ''}</span>
      <button
        type="button"
        disabled={disabled}
        onClick={onClear}
        className="rounded border px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-critical/50 hover:bg-critical-wash hover:text-critical disabled:cursor-default disabled:opacity-40 disabled:hover:border-line disabled:hover:bg-transparent disabled:hover:text-muted"
      >
        Clear
      </button>
    </div>
  );
}
