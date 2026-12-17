'use client';

import { LoaderCircle } from 'lucide-react';

const FLEX_PATTERN = [1.4, 1.1, 1, 0.85, 0.85, 0.7] as const;

/** Staggered shimmer rows with a centered in-table loader pill. */
export function GridSkeletonOverlay({
  columns,
  rows = 8,
  label,
}: {
  columns: number;
  rows?: number;
  label: string;
}) {
  const colCount = Math.max(3, Math.min(columns, 7));
  return (
    <div role="status" aria-label={`Loading ${label}`} className="relative overflow-hidden">
      <div className="grid divide-y divide-line/60 overflow-hidden">
        <div className="flex h-10 items-center gap-3 bg-surface-subtle px-5">
          {Array.from({ length: colCount }, (_, colIndex) => (
            <div
              key={colIndex}
              className="h-3 animate-pulse rounded bg-line/70"
              style={{ flex: FLEX_PATTERN[colIndex % FLEX_PATTERN.length] }}
            />
          ))}
        </div>
        {Array.from({ length: rows }, (_, rowIndex) => (
          <div key={rowIndex} className="flex h-11 items-center gap-3 px-5">
            {Array.from({ length: colCount }, (_, colIndex) => (
              <div
                key={colIndex}
                className="h-4 animate-pulse rounded bg-ground"
                style={{
                  flex: FLEX_PATTERN[colIndex % FLEX_PATTERN.length],
                  animationDelay: `${rowIndex * 50 + colIndex * 30}ms`,
                }}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
        <div className="inline-flex items-center gap-2.5 rounded-xl border bg-raised/95 px-4 py-2.5 text-sm font-medium text-ink shadow-md backdrop-blur-xs">
          <LoaderCircle className="size-4 animate-spin text-primary" aria-hidden />
          <span>Loading {label.toLowerCase()}…</span>
        </div>
      </div>
    </div>
  );
}
