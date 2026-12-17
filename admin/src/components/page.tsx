import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Page({
  title,
  about,
  actions,
  children,
}: {
  title: ReactNode;
  about?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto grid max-w-[86rem] gap-5 p-4 md:p-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1>{title}</h1>
          {about && <div className="max-w-prose text-muted">{about}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Panel({
  title,
  actions,
  flush = false,
  className,
  children,
}: {
  title?: string;
  actions?: ReactNode;
  /** Lets a table reach the panel's edges. */
  flush?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn('min-w-0 rounded-lg border bg-surface', className)} aria-label={title}>
      {(title || actions) && (
        <div className="flex min-h-13 flex-wrap items-center justify-between gap-2 px-5 pt-3 pb-1">
          {title && <h2>{title}</h2>}
          {actions}
        </div>
      )}
      <div className={cn(!flush && 'px-5 pt-2 pb-5', !title && !flush && 'pt-5')}>{children}</div>
    </section>
  );
}

export function Facts({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-2">
      {items.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted">{name}</dt>
          <dd className="min-w-0 break-words">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
