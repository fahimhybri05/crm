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
  Search,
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
import { CommandPalette } from './command-palette';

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
    <span
      className="grid size-8 shrink-0 place-items-center rounded-xl border bg-surface/80 p-1.5 shadow-2xs"
      aria-hidden
    >
      <span className="grid w-full gap-1">
        <span className="h-1 rounded-full bg-service" />
        <span className="flex gap-1">
          <span className="h-1 flex-[3] rounded-full bg-commission" />
          <span className="h-1 flex-1 rounded-full bg-commission" />
        </span>
      </span>
    </span>
  );
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const last = parts.at(-1);
  if (!first) return 'U';
  if (parts.length === 1 || !last) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ''}${last[0] ?? ''}`.toUpperCase();
}

export function Shell({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  return (
    <div className="md:grid md:grid-cols-[16.25rem_1fr]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2 focus:shadow-lg"
      >
        Skip to content
      </a>
      <div className="md:sticky md:top-0 md:h-dvh md:p-3">
        <aside className="glass-rail flex flex-col border-b md:h-full md:overflow-hidden md:rounded-[22px] md:border">
          <div className="flex items-center justify-between gap-2.5 px-4 py-3 md:px-4 md:py-3.5">
            <div className="flex items-center gap-3">
              <div className="hidden items-center gap-1.5 md:flex" aria-hidden="true">
                <span className="size-2.5 rounded-full bg-mac-close/90 shadow-2xs" />
                <span className="size-2.5 rounded-full bg-mac-min/90 shadow-2xs" />
                <span className="size-2.5 rounded-full bg-mac-max/90 shadow-2xs" />
              </div>
              <Link href="/" className="flex items-center gap-2 text-base font-bold tracking-tight">
                <BrandMark />
                <span>Sales CRM</span>
              </Link>
            </div>
            <div className="flex items-center gap-1 md:hidden">
              <button
                type="button"
                className="rounded-full p-1.5 text-muted transition-colors hover:bg-black/[0.06] hover:text-ink dark:hover:bg-white/[0.1]"
                aria-label="Quick search"
                onClick={() => setPaletteOpen(true)}
              >
                <Search className="size-4.5" />
              </button>
              <button
                type="button"
                className="rounded-full p-1.5 transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
                aria-expanded={isOpen}
                aria-controls="menu"
                aria-label="Menu"
                onClick={() => setOpen(!isOpen)}
              >
                <Menu className="size-5" />
              </button>
            </div>
          </div>

          <div className="hidden px-3 pb-2.5 md:block">
            <button
              type="button"
              aria-label="Quick search"
              onClick={() => setPaletteOpen(true)}
              className="flex h-8.5 w-full items-center justify-between gap-2 rounded-full border border-black/[0.06] bg-black/[0.045] px-3 text-xs text-muted shadow-[inset_0_1px_2px_rgba(0,0,0,0.05)] transition-all hover:bg-black/[0.07] hover:text-ink dark:border-white/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
            >
              <span className="flex items-center gap-2">
                <Search className="size-3.5 shrink-0" aria-hidden />
                <span>Spotlight…</span>
              </span>
              <kbd className="rounded-full bg-surface/80 px-2 py-0.5 text-[10px] font-semibold shadow-2xs dark:bg-white/[0.12]">
                ⌘K
              </kbd>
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
      </div>
      <main id="content" className="min-w-0">
        {children}
      </main>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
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
                          'flex items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-sm transition-all',
                          active
                            ? 'bg-primary/14 font-semibold text-primary shadow-2xs ring-1 ring-inset ring-primary/15 dark:bg-primary/22'
                            : 'hover:bg-black/[0.045] dark:hover:bg-white/[0.06]',
                        )}
                      >
                        <Icon className="size-4.5 shrink-0" aria-hidden />
                        <span className="truncate">{label}</span>
                        {href === '/exceptions' && open > 0 && (
                          <span className="ml-auto rounded-full border border-warning/20 bg-warning-wash px-2 py-0.5 text-xs leading-none font-semibold text-warning">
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
  const button =
    'rounded-full p-2 text-muted transition-colors hover:bg-black/[0.06] hover:text-ink dark:hover:bg-white/[0.1]';
  return (
    <div className="flex items-center gap-1.5 border-t bg-glass-subtle px-3 py-3">
      <Link
        href="/account"
        onClick={onNavigate}
        className="mr-auto flex min-w-0 items-center gap-2.5 rounded-[12px] px-2 py-1 transition-colors hover:bg-black/[0.045] dark:hover:bg-white/[0.06]"
      >
        <span
          className="grid size-8 shrink-0 place-items-center rounded-full bg-selected text-xs font-bold text-primary ring-1 ring-primary/20"
          aria-hidden
        >
          {initialsOf(user.displayName)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{user.displayName}</span>
          <span className="block truncate text-xs text-muted">Your account</span>
        </span>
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
