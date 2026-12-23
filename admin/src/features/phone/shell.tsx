'use client';

import { CalendarClock, ListOrdered, Plus, Wallet, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session';

interface Tab {
  href: string;
  label: string;
  icon: LucideIcon;
  /** The tab is shown only when this holds for the session. */
  shown: (session: ReturnType<typeof useSession>) => boolean;
}

const TABS: readonly Tab[] = [
  { href: '/m', label: 'Today', icon: CalendarClock, shown: ({ can }) => can('orders.view') },
  { href: '/m/orders', label: 'Orders', icon: ListOrdered, shown: ({ can }) => can('orders.view') },
  { href: '/m/new', label: 'New', icon: Plus, shown: ({ can }) => can('orders.create') },
  {
    href: '/m/pay',
    label: 'Pay',
    icon: Wallet,
    shown: ({ can, agentId }) => agentId !== null && can('commission.view_own'),
  },
];

const isActive = (pathname: string, href: string): boolean =>
  href === '/m' ? pathname === '/m' : pathname === href || pathname.startsWith(`${href}/`);

/** The phone app's frame: the page scrolls, the tab bar stays within reach of the thumb. */
export function PhoneShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const pathname = usePathname();
  const tabs = TABS.filter((tab) => tab.shown(session));
  useRegisterServiceWorker();
  return (
    <div className="phone min-h-dvh pb-[calc(4.5rem+env(safe-area-inset-bottom))]">
      <main className="mx-auto grid max-w-xl gap-5 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6">
        {children}
      </main>
      <nav
        aria-label="Phone app"
        className="glass-bar fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto flex max-w-xl">
          {tabs.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <li key={href} className="flex-1">
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-[4.5rem] flex-col items-center justify-center gap-1 text-xs font-semibold text-muted transition-colors',
                    active && 'text-primary',
                  )}
                >
                  {href === '/m/new' ? (
                    <span className="grid size-9 place-items-center rounded-full bg-primary text-on-primary">
                      <Icon className="size-5" aria-hidden />
                    </span>
                  ) : (
                    <Icon className="size-6" aria-hidden />
                  )}
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

/**
 * Registers the worker that makes the app installable and opens an offline page when there is no
 * network. Its scope is the phone app only, so the full CRM's pages never pass through it. Only in
 * a production build: in development it would serve stale code.
 */
function useRegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/m' }).catch(() => {
      // Without the worker the app still works online; it only cannot be installed.
    });
  }, []);
}

/** A screen's title row. */
export function PhoneHeader({
  title,
  about,
  action,
}: {
  title: ReactNode;
  about?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="flex items-end justify-between gap-3">
      <div className="grid min-w-0 gap-0.5">
        <h1 className="text-[1.75rem] leading-tight font-bold">{title}</h1>
        {about && <p className="text-muted">{about}</p>}
      </div>
      {action}
    </header>
  );
}
