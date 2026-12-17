'use client';

import { SlidersHorizontal, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { shiftDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { Button } from './ui/button';

export interface FilterChipItem {
  key: string;
  label: string;
  value: string;
  onClear: () => void;
}

export function FilterBar({
  primary,
  secondary,
  secondaryCount = 0,
  chips = [],
  onClearAll,
  className,
}: {
  primary: ReactNode;
  secondary?: ReactNode;
  secondaryCount?: number;
  chips?: readonly FilterChipItem[];
  onClearAll?: () => void;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(secondaryCount > 0);
  const hasFilters = chips.length > 0;

  return (
    <div className={cn('grid gap-3 border-b p-4', className)}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
          {primary}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {secondary && (
            <Button
              variant={expanded || secondaryCount > 0 ? 'quiet' : 'secondary'}
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              <SlidersHorizontal aria-hidden />
              More filters
              {secondaryCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 py-0.5 text-xs leading-none font-semibold text-on-primary">
                  {secondaryCount}
                </span>
              )}
            </Button>
          )}
          {hasFilters && onClearAll && (
            <Button variant="quiet" onClick={onClearAll}>
              Clear all
            </Button>
          )}
        </div>
      </div>

      {secondary && expanded && (
        <div className="grid gap-3 rounded-xl border bg-surface-subtle/70 p-3 backdrop-blur-sm">
          {secondary}
        </div>
      )}

      {hasFilters && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
          <span className="mr-1 text-xs font-medium text-muted">Active:</span>
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.onClear}
              aria-label={`Remove ${chip.label}: ${chip.value}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/20 bg-selected/75 px-2.5 py-0.5 text-xs font-medium text-ink backdrop-blur-xs transition-colors hover:bg-selected"
            >
              <span className="text-muted">{chip.label}:</span>
              <span className="truncate font-semibold text-primary">{chip.value}</span>
              <X className="size-3.5 shrink-0 text-muted" aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DateRangePresets({
  from,
  to,
  onSelect,
  label = 'Quick dates',
}: {
  from: string | undefined;
  to: string | undefined;
  onSelect: (range: { from: string; to: string }) => void;
  label?: string;
}) {
  const { today } = useSession();
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const lastOfPrevious = shiftDate(firstOfMonth, -1);
  const presets = [
    { id: 'today', text: 'Today', from: today, to: today },
    { id: '7d', text: '7 days', from: shiftDate(today, -6), to: today },
    { id: '30d', text: '30 days', from: shiftDate(today, -29), to: today },
    { id: '90d', text: '90 days', from: shiftDate(today, -89), to: today },
    { id: 'month', text: 'This month', from: firstOfMonth, to: today },
    {
      id: 'prev',
      text: 'Last month',
      from: `${lastOfPrevious.slice(0, 7)}-01`,
      to: lastOfPrevious,
    },
  ] as const;

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-1 text-xs font-medium text-muted">{label}:</span>
      {presets.map((preset) => {
        const active = from === preset.from && to === preset.to;
        return (
          <button
            key={preset.id}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect({ from: preset.from, to: preset.to })}
            className={cn(
              'rounded-md border px-2 py-1 text-xs font-medium transition-colors',
              active
                ? 'border-primary bg-selected font-semibold text-primary'
                : 'bg-surface text-muted hover:bg-ground hover:text-ink',
            )}
          >
            {preset.text}
          </button>
        );
      })}
    </div>
  );
}
