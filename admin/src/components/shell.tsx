'use client';

import { api } from '@crm/contracts';
import type { Permission } from '@crm/domain';
import {
  BadgeDollarSign,
  BookUser,
  ChartNoAxesColumn,
  CircleAlert,
  FileUp,
  HandCoins,
  ListOrdered,
  LogOut,
  Menu,
  Moon,
  Package,
  ScrollText,
  Settings2,
  Sun,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useEffect, useState, type ReactNode } from 'react';
import { useAction, useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session';

interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
}

const GROUPS: readonly { title: string; items: readonly Item[] }[] = [
  {
    title: 'Operations',
    items: [
      { href: '/', label: 'Dashboard', icon: ChartNoAxesColumn, permission: 'reports.view' },
      { href: '/orders', label: 'Orders', icon: ListOrdered, permission: 'orders.view' },
      {
        href: '/commission',
        label: 'Commission',
        icon: BadgeDollarSign,
        permission: 'payouts.view',
      },
      { href: '/agent-pay', label: 'Agent pay', icon: HandCoins, permission: 'payouts.view' },
      {
        href: '/exceptions',
        label: 'Exceptions',
        icon: CircleAlert,
        permission: 'exceptions.view',
      },
      { href: '/customers', label: 'Customers', icon: BookUser, permission: 'customers.view' },
      { href: '/imports', label: 'Imports', icon: FileUp, permission: 'imports.upload' },
    ],
  },
  {
    title: 'Administration',
    items: [
      { href: '/team', label: 'Agents and sources', icon: Users, permission: 'reference.manage' },
      { href: '/products', label: 'Products', icon: Package, permission: 'reference.manage' },
      { href: '/rules', label: 'Business rules', icon: Settings2, permission: 'policies.manage' },
      { href: '/users', label: 'Users', icon: UserCog, permission: 'users.manage' },
      { href: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.view' },
    ],
  },
];

function BrandMark() {
  return (
    <span className="grid w-5 shrink-0 gap-1" aria-hidden>
      <span className="h-1 rounded-full bg-service" />
      <span className="flex gap-1">
        <span className="h-1 flex-[3] rounded-full bg-commission" />
        <span className="h-1 flex-1 rounded-full bg-commission" />
      </span>
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);
  return (
    <div className="md:grid md:grid-cols-[15rem_1fr]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2 focus:shadow-lg"
      >
        Skip to content
      </a>
      <aside className="border-b bg-surface md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:border-r md:border-b-0">
        <div className="flex items-center justify-between px-4 py-3.5 md:px-5 md:py-4">
          <Link href="/" className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
            <BrandMark />
            <span>Sales CRM</span>
          </Link>
          <button
            type="button"
            className="rounded-md p-1.5 hover:bg-ground md:hidden"
            aria-expanded={isOpen}
            aria-controls="menu"
            aria-label="Menu"
            onClick={() => setOpen(!isOpen)}
          >
            <Menu className="size-5" />
          </button>
        </div>
        <div
          id="menu"
          className={cn(
            'min-h-0 flex-1 flex-col justify-between overflow-y-auto md:flex',
            isOpen ? 'flex border-t md:border-t-0' : 'hidden',
          )}
        >
          <Navigation onNavigate={() => setOpen(false)} />
          <UserMenu onNavigate={() => setOpen(false)} />
        </div>
      </aside>
      <main id="content" className="min-w-0">
        {children}
      </main>
    </div>
  );
}

function Navigation({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  const { can } = useSession();
  const summary = useApi(
    api.exceptions.summary,
    {},
    { enabled: can('exceptions.view'), refetchInterval: 60_000 },
  );
  const open = summary.data?.items.reduce((sum, item) => sum + item.count, 0) ?? 0;
  const isCurrent = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav aria-label="Main" className="grid gap-4 px-3 py-2 pb-4">
      {GROUPS.map((group, index) => {
        const items = group.items.filter((item) => can(item.permission));
        return (
          items.length > 0 && (
            <div key={group.title} className={cn('grid gap-1', index > 0 && 'border-t pt-3.5')}>
              <p className="px-2.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
                {group.title}
              </p>
              <ul className="grid gap-0.5">
                {items.map(({ href, label, icon: Icon }) => {
                  const active = isCurrent(href);
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors hover:bg-ground',
                          active &&
                            'bg-selected font-semibold text-primary before:absolute before:top-1.5 before:bottom-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary',
                        )}
                      >
                        <Icon className="size-4.5 shrink-0" aria-hidden />
                        <span className="truncate">{label}</span>
                        {href === '/exceptions' && open > 0 && (
                          <span className="ml-auto rounded-full bg-warning-wash px-2 py-0.5 text-xs leading-none font-semibold text-warning">
                            {open}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        );
      })}
    </nav>
  );
}

function UserMenu({ onNavigate }: { onNavigate: () => void }) {
  const { user } = useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const signOut = useAction(api.auth.signOut, [], () => location.assign('/sign-in'));
  const button = 'rounded-md p-2 text-muted transition-colors hover:bg-ground hover:text-ink';
  return (
    <div className="flex items-center gap-1 border-t bg-surface-subtle/70 px-3 py-3">
      <Link
        href="/account"
        onClick={onNavigate}
        className="mr-auto min-w-0 rounded-md px-2.5 py-1 hover:bg-ground"
      >
        <span className="block truncate font-medium">{user.displayName}</span>
        <span className="block truncate text-xs text-muted">Your account</span>
      </Link>
      <button
        type="button"
        className={button}
        aria-label="Switch between light and dark"
        onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      >
        <Sun className="hidden size-4.5 dark:block" />
        <Moon className="size-4.5 dark:hidden" />
      </button>
      <button
        type="button"
        className={button}
        aria-label="Sign out"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate({})}
      >
        <LogOut className="size-4.5" />
      </button>
    </div>
  );
}
