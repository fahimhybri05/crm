'use client';

const FLEX_PATTERN = [1.4, 1.1, 1, 0.85, 0.85, 0.7] as const;

/** Staggered shimmer rows matching the AG Grid skeleton overlay reference. */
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
    <div
      role="status"
      aria-label={`Loading ${label}`}
      className="grid divide-y divide-line/60 overflow-hidden"
    >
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
  );
}
