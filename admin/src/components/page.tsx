import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Page({
  title,
  about,
  back,
  actions,
  children,
}: {
  title: ReactNode;
  about?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto grid max-w-[90rem] gap-5 p-4 md:p-7">
      {back && (
        <Link
          href={back.href}
          className="inline-flex w-fit items-center gap-1.5 rounded-full border bg-surface/70 px-3 py-1 text-xs font-medium text-muted backdrop-blur-md transition-all hover:border-primary/30 hover:bg-surface hover:text-primary"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          {back.label}
        </Link>
      )}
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

export function ViewportPage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex h-[calc(100dvh-3.5rem)] min-h-0 flex-col gap-3 overflow-hidden p-3 md:h-dvh md:py-3 md:pr-3 md:pl-1',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Panel({
  title,
  description,
  actions,
  flush = false,
  fillHeight = false,
  className,
  children,
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** Lets a table reach the panel's edges. */
  flush?: boolean;
  /** Fills remaining height in a ViewportPage so only inner table data scrolls. */
  fillHeight?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        'glass-panel min-w-0 overflow-hidden rounded-[22px]',
        fillHeight && 'flex min-h-0 flex-1 flex-col',
        className,
      )}
      aria-label={title}
    >
      {(title || description || actions) && (
        <div className="flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-2 px-5 pt-3.5 pb-1.5">
          <div className="grid gap-0.5">
            {title && <h2>{title}</h2>}
            {description && <div className="text-sm text-muted">{description}</div>}
          </div>
          {actions}
        </div>
      )}
      <div
        className={cn(
          !flush && 'px-5 pt-2 pb-5',
          !title && !description && !flush && 'pt-5',
          fillHeight && 'flex min-h-0 flex-1 flex-col',
        )}
      >
        {children}
      </div>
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
