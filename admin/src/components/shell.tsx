'use client';

import { api } from '@crm/contracts';
import type { Permission } from '@crm/domain';
import {
  BadgeDollarSign,
  Landmark,
  BookUser,
  ChartNoAxesColumn,
  ChartNoAxesCombined,
  CircleAlert,
  FileSpreadsheet,
  FileText,
  FileUp,
  Globe,
  Inbox,
  HandCoins,
  ListOrdered,
  Megaphone,
  LogOut,
  CalendarDays,
  ListChecks,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Search,
  Settings2,
  Smartphone,
  Sun,
  Tag,
  Tags,
  Trash2,
  UserCog,
  UserPlus,
  Users,
  type LucideIcon,
  KeyRound,
  ShieldX,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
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
      { href: '/reports', label: 'Reports', icon: ChartNoAxesCombined, permission: 'reports.view' },
      { href: '/orders', label: 'Orders', icon: ListOrdered, permission: 'orders.view' },
      { href: '/installs', label: 'Installs', icon: CalendarDays, permission: 'orders.view' },
      {
        href: '/commission',
        label: 'Commission',
        icon: BadgeDollarSign,
        permission: 'payouts.view',
      },
      {
        href: '/commission/month',
        label: 'Commission month',
        icon: Landmark,
        permission: 'commission.view_dealer',
      },
      {
        href: '/commission/statements',
        label: 'Statements',
        icon: FileSpreadsheet,
        permission: 'commission.reconcile',
      },
      { href: '/agent-pay', label: 'Agent pay', icon: HandCoins, permission: 'payouts.view' },
      { href: '/ad-spend', label: 'Ad spend', icon: Megaphone, permission: 'ad_spend.view' },
      {
        href: '/exceptions',
        label: 'Exceptions',
        icon: CircleAlert,
        permission: 'exceptions.view',
      },
      { href: '/leads', label: 'Leads', icon: Inbox, permission: 'leads.view' },
      {
        href: '/applicants',
        label: 'Applicants',
        icon: UserPlus,
        permission: 'applicants.view',
      },
      { href: '/customers', label: 'Customers', icon: BookUser, permission: 'customers.view' },
      { href: '/agreements', label: 'Agreements', icon: FileText, permission: 'orders.create' },
      { href: '/imports', label: 'Imports', icon: FileUp, permission: 'imports.upload' },
    ],
  },
  {
    title: 'Administration',
    items: [
      { href: '/team', label: 'Agents and sources', icon: Users, permission: 'reference.manage' },
      { href: '/products', label: 'Products', icon: Package, permission: 'reference.manage' },
      {
        href: '/statuses',
        label: 'Order statuses',
        icon: ListChecks,
        permission: 'reference.manage',
      },
      {
        href: '/leads/statuses',
        label: 'Lead statuses',
        icon: Tags,
        permission: 'reference.manage',
      },
      { href: '/website/pages', label: 'Website pages', icon: FileText, permission: 'cms.manage' },
      { href: '/website/pricing', label: 'Pricing plans', icon: Tag, permission: 'cms.manage' },
      { href: '/website', label: 'Website settings', icon: Globe, permission: 'cms.manage' },
      { href: '/rules', label: 'Business rules', icon: Settings2, permission: 'policies.manage' },
      { href: '/users', label: 'Users', icon: UserCog, permission: 'users.manage' },
      { href: '/api-tokens', label: 'API tokens', icon: KeyRound, permission: 'api_tokens.manage' },
      {
        href: '/orders/deleted',
        label: 'Deleted orders',
        icon: Trash2,
        permission: 'orders.delete',
      },
      {
        href: '/retention',
        label: 'Data retention',
        icon: ShieldX,
        permission: 'retention.purge',
      },
      { href: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.view' },
    ],
  },
];

const SIDEBAR_KEY = 'crm:sidebar:collapsed';
const sidebarListeners = new Set<() => void>();

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

function subscribeSidebar(listener: () => void): () => void {
  sidebarListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIDEBAR_KEY || event.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    sidebarListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function toggleSidebarCollapsed() {
  const next = !readSidebarCollapsed();
  try {
    window.localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
  } catch {
    // Ignore storage quota or private mode failures.
  }
  for (const listener of sidebarListeners) listener();
}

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
  const collapsed = useSyncExternalStore(subscribeSidebar, readSidebarCollapsed, () => false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === '\\') {
        event.preventDefault();
        toggleSidebarCollapsed();
      } else if (isOpen && event.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  return (
    <div
      className={cn(
        'transition-[grid-template-columns] duration-200 md:grid print:!block',
        collapsed ? 'md:grid-cols-[5.25rem_1fr]' : 'md:grid-cols-[16.25rem_1fr]',
      )}
    >
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2 focus:shadow-lg"
      >
        Skip to content
      </a>
      <div className="md:sticky md:top-0 md:h-dvh md:p-3 print:hidden">
        <aside className="glass-rail flex flex-col border-b md:h-full md:overflow-hidden md:rounded-[22px] md:border">
          <div
            className={cn(
              'flex items-center justify-between gap-2 px-4 py-3 md:py-3.5',
              collapsed && 'md:flex-col md:gap-2.5 md:px-2',
            )}
          >
            <Link
              href="/"
              title="Sales CRM"
              className="flex min-w-0 items-center gap-2.5 text-base font-bold tracking-tight whitespace-nowrap"
            >
              <BrandMark />
              <span className={cn(collapsed && 'md:sr-only')}>Sales CRM</span>
            </Link>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar (⌘\\)' : 'Collapse sidebar (⌘\\)'}
              className="hidden rounded-full p-1.5 text-muted transition-colors hover:bg-black/[0.06] hover:text-ink md:inline-flex dark:hover:bg-white/[0.1]"
            >
              {collapsed ? (
                <PanelLeftOpen className="size-4" aria-hidden />
              ) : (
                <PanelLeftClose className="size-4" aria-hidden />
              )}
            </button>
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

          <div className={cn('hidden pb-2.5 md:block', collapsed ? 'px-2.5' : 'px-3')}>
            <button
              type="button"
              aria-label="Quick search"
              title="Spotlight search (⌘K)"
              onClick={() => setPaletteOpen(true)}
              className={cn(
                'flex h-8.5 w-full items-center rounded-full border border-black/[0.06] bg-black/[0.045] text-xs text-muted shadow-[inset_0_1px_2px_rgba(0,0,0,0.05)] transition-all hover:bg-black/[0.07] hover:text-ink dark:border-white/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]',
                collapsed ? 'justify-center px-0' : 'justify-between gap-2 px-3',
              )}
            >
              <span className="flex items-center gap-2">
                <Search className="size-3.5 shrink-0" aria-hidden />
                <span className={cn(collapsed && 'sr-only')}>Spotlight…</span>
              </span>
              {!collapsed && (
                <kbd className="rounded-full bg-surface/80 px-2 py-0.5 text-[10px] font-semibold shadow-2xs dark:bg-white/[0.12]">
                  ⌘K
                </kbd>
              )}
            </button>
          </div>

          <div
            id="menu"
            className={cn(
              'min-h-0 flex-1 flex-col justify-between overflow-y-auto md:flex',
              isOpen ? 'flex border-t md:border-t-0' : 'hidden',
            )}
          >
            <Navigation collapsed={collapsed} onNavigate={() => setOpen(false)} />
            <UserMenu collapsed={collapsed} onNavigate={() => setOpen(false)} />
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

function Navigation({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
  const pathname = usePathname();
  const { can, agentId } = useSession();
  // An agent's login has no list of agents, only its own statement.
  const ownPay: Item | null =
    agentId && can('commission.view_own') && !can('payouts.view')
      ? {
          href: `/agent-pay/${agentId}`,
          label: 'My pay',
          icon: HandCoins,
          permission: 'commission.view_own',
        }
      : null;
  const summary = useApi(
    api.exceptions.summary,
    {},
    { enabled: can('exceptions.view'), refetchInterval: 60_000 },
  );
  const open = summary.data?.items.reduce((sum, item) => sum + item.count, 0) ?? 0;
  const matches = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
  // A deeper item, such as /commission/month, wins over the item it sits under.
  const isCurrent = (href: string) =>
    matches(href) &&
    !GROUPS.some((group) =>
      group.items.some((item) => item.href.startsWith(`${href}/`) && matches(item.href)),
    );
  return (
    <nav
      aria-label="Main"
      className={cn('grid gap-4 py-2 pb-4', collapsed ? 'md:px-2 px-3' : 'px-3')}
    >
      {GROUPS.map((group, index) => {
        const items = [
          ...group.items.filter((item) => can(item.permission)),
          ...(index === 0 && ownPay ? [ownPay] : []),
        ];
        return (
          items.length > 0 && (
            <div key={group.title} className={cn('grid gap-1', index > 0 && 'border-t pt-3.5')}>
              <p
                className={cn(
                  'px-2.5 text-[11px] font-semibold tracking-wider text-muted uppercase',
                  collapsed && 'md:sr-only',
                )}
              >
                {group.title}
              </p>
              <ul className="grid gap-0.5">
                {items.map(({ href, label, icon: Icon }) => {
                  const active = isCurrent(href);
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        title={collapsed ? label : undefined}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-sm transition-all',
                          collapsed && 'md:justify-center md:px-0',
                          active
                            ? 'bg-primary/14 font-semibold text-primary shadow-2xs ring-1 ring-inset ring-primary/15 dark:bg-primary/22'
                            : 'hover:bg-black/[0.045] dark:hover:bg-white/[0.06]',
                        )}
                      >
                        <Icon className="size-4.5 shrink-0" aria-hidden />
                        <span className={cn('truncate', collapsed && 'md:sr-only')}>{label}</span>
                        {href === '/exceptions' && open > 0 && (
                          <span
                            className={cn(
                              'rounded-full border border-warning/20 bg-warning-wash px-2 py-0.5 text-xs leading-none font-semibold text-warning',
                              collapsed
                                ? 'ml-auto md:absolute md:top-1 md:right-1 md:ml-0 md:px-1 md:text-[10px]'
                                : 'ml-auto',
                            )}
                          >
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

function UserMenu({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
  const { user } = useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const signOut = useAction(api.auth.signOut, [], () => location.assign('/sign-in'));
  const button =
    'rounded-full p-2 text-muted transition-colors hover:bg-black/[0.06] hover:text-ink dark:hover:bg-white/[0.1]';
  return (
    <div
      className={cn(
        'flex items-center gap-1.5 border-t bg-glass-subtle px-3 py-3',
        collapsed && 'md:flex-col md:px-2',
      )}
    >
      <Link
        href="/account"
        title={collapsed ? `${user.displayName} (Your account)` : undefined}
        onClick={onNavigate}
        className={cn(
          'flex min-w-0 items-center gap-2.5 rounded-[12px] px-2 py-1 transition-colors hover:bg-black/[0.045] dark:hover:bg-white/[0.06]',
          collapsed ? 'md:px-1' : 'mr-auto',
        )}
      >
        <span
          className="grid size-8 shrink-0 place-items-center rounded-full bg-selected text-xs font-bold text-primary ring-1 ring-primary/20"
          aria-hidden
        >
          {initialsOf(user.displayName)}
        </span>
        <span className={cn('min-w-0', collapsed && 'md:sr-only')}>
          <span className="block truncate text-sm font-medium">{user.displayName}</span>
          <span className="block truncate text-xs text-muted">Your account</span>
        </span>
      </Link>
      <button
        type="button"
        className={button}
        aria-label="Switch between light and dark"
        title="Switch between light and dark"
        onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      >
        <Sun className="hidden size-4.5 dark:block" />
        <Moon className="size-4.5 dark:hidden" />
      </button>
      <Link
        href="/m"
        className={button}
        aria-label="Open the phone app"
        title="Open the phone app"
        onClick={onNavigate}
      >
        <Smartphone className="size-4.5" />
      </Link>
      <button
        type="button"
        className={button}
        aria-label="Sign out"
        title="Sign out"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate({})}
      >
        <LogOut className="size-4.5" />
      </button>
    </div>
  );
}
