'use client';

import { api } from '@crm/contracts';
import type { Permission } from '@crm/domain';
import {
  BadgeDollarSign,
  BookUser,
  ChartNoAxesColumn,
  CircleAlert,
  CornerDownLeft,
  FileText,
  FileUp,
  HandCoins,
  ListOrdered,
  LoaderCircle,
  Moon,
  Package,
  Plus,
  ScrollText,
  Search,
  Settings2,
  SlidersHorizontal,
  Sun,
  UserCheck,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { Dialog as Radix } from 'radix-ui';
import { useEffect, useMemo, useState } from 'react';
import { COMMISSION_LABELS } from '@/components/line-status';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { plural } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useDebouncedValue } from '@/lib/use-debounce';

interface PaletteResult {
  id: string;
  label: string;
  detail?: string;
  group: string;
  href?: string;
  icon: LucideIcon;
  action?: 'toggle-theme';
}

interface NavCommand {
  id: string;
  label: string;
  group: string;
  href?: string;
  keywords: string;
  icon: LucideIcon;
  permission?: Permission;
  action?: 'toggle-theme';
}

const COMMANDS: readonly NavCommand[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    group: 'Navigate',
    href: '/',
    keywords: 'home summary charts kpi reports',
    icon: ChartNoAxesColumn,
    permission: 'reports.view',
  },
  {
    id: 'orders',
    label: 'Orders',
    group: 'Navigate',
    href: '/orders',
    keywords: 'sales list search filter install',
    icon: ListOrdered,
    permission: 'orders.view',
  },
  {
    id: 'new-order',
    label: 'New order',
    group: 'Quick actions',
    href: '/orders/new',
    keywords: 'create add sale customer',
    icon: Plus,
    permission: 'orders.create',
  },
  {
    id: 'commission',
    label: 'Commission',
    group: 'Navigate',
    href: '/commission',
    keywords: 'missing disputed expected clawed back payouts',
    icon: BadgeDollarSign,
    permission: 'payouts.view',
  },
  {
    id: 'agent-pay',
    label: 'Agent pay',
    group: 'Navigate',
    href: '/agent-pay',
    keywords: 'payroll earned paid payable balance statement',
    icon: HandCoins,
    permission: 'payouts.view',
  },
  {
    id: 'agent-rates',
    label: 'Agent rates',
    group: 'Navigate',
    href: '/agent-pay/rates',
    keywords: 'rate card product commission',
    icon: SlidersHorizontal,
    permission: 'payouts.view',
  },
  {
    id: 'exceptions',
    label: 'Exceptions',
    group: 'Navigate',
    href: '/exceptions',
    keywords: 'problems errors settle resolve warnings',
    icon: CircleAlert,
    permission: 'exceptions.view',
  },
  {
    id: 'customers',
    label: 'Customers',
    group: 'Navigate',
    href: '/customers',
    keywords: 'directory phone email address',
    icon: BookUser,
    permission: 'customers.view',
  },
  {
    id: 'agreements',
    label: 'Agreements',
    group: 'Navigate',
    href: '/agreements',
    keywords: 'pdf upload signed contract review',
    icon: FileText,
    permission: 'orders.create',
  },
  {
    id: 'imports',
    label: 'Imports',
    group: 'Navigate',
    href: '/imports',
    keywords: 'csv upload spreadsheet batch',
    icon: FileUp,
    permission: 'imports.upload',
  },
  {
    id: 'team',
    label: 'Agents and sources',
    group: 'Administration',
    href: '/team',
    keywords: 'agents sales sources reference',
    icon: Users,
    permission: 'reference.manage',
  },
  {
    id: 'products',
    label: 'Products',
    group: 'Administration',
    href: '/products',
    keywords: 'plans bundles catalog rates',
    icon: Package,
    permission: 'reference.manage',
  },
  {
    id: 'rules',
    label: 'Business rules',
    group: 'Administration',
    href: '/rules',
    keywords: 'policy versions payout mapping',
    icon: Settings2,
    permission: 'policies.manage',
  },
  {
    id: 'users',
    label: 'Users',
    group: 'Administration',
    href: '/users',
    keywords: 'staff roles permissions access',
    icon: UserCog,
    permission: 'users.manage',
  },
  {
    id: 'audit',
    label: 'Audit log',
    group: 'Administration',
    href: '/audit',
    keywords: 'events history security trail',
    icon: ScrollText,
    permission: 'audit.view',
  },
  {
    id: 'account',
    label: 'Your account',
    group: 'Preferences',
    href: '/account',
    keywords: 'profile password two factor 2fa',
    icon: UserCheck,
  },
  {
    id: 'toggle-theme',
    label: 'Switch between light and dark',
    group: 'Preferences',
    keywords: 'theme dark light appearance mode glass',
    icon: Moon,
    action: 'toggle-theme',
  },
];

/** Global Cmd/Ctrl+K Spotlight quick navigation, entity search, and action launcher. */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { can } = useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [rawIndex, setRawIndex] = useState(0);
  const debounced = useDebouncedValue(query.trim(), 220);
  const searchActive = open && debounced.length >= 2;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuery('');
        setRawIndex(0);
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onOpenChange, open]);

  const ordersQuery = useApi(
    api.orders.list,
    { query: { search: debounced, limit: 5 } },
    { enabled: searchActive && can('orders.view') },
  );
  const customersQuery = useApi(
    api.customers.list,
    { query: { search: debounced, limit: 5 } },
    { enabled: searchActive && can('customers.view') },
  );
  const isSearchingEntities = searchActive && (ordersQuery.isFetching || customersQuery.isFetching);

  const availableCommands = useMemo(
    () => COMMANDS.filter((item) => !item.permission || can(item.permission)),
    [can],
  );

  const results = useMemo<PaletteResult[]>(() => {
    const q = query.trim().toLowerCase();
    const matchedNav = !q
      ? availableCommands
      : availableCommands.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.group.toLowerCase().includes(q) ||
            item.keywords.toLowerCase().includes(q),
        );

    const list: PaletteResult[] = matchedNav.map((item) => ({
      id: item.id,
      label: item.label,
      group: item.group,
      href: item.href,
      icon: item.icon,
      action: item.action,
    }));

    if (searchActive) {
      for (const order of ordersQuery.data?.items ?? []) {
        list.push({
          id: `order-${order.id}`,
          label: order.customer.name || 'Order',
          detail: [
            order.accountNumber ?? order.orderNumber ?? 'No ref',
            `${order.status.name} / ${COMMISSION_LABELS[order.commissionStatus]}`,
          ].join(' · '),
          group: 'Orders',
          href: `/orders/${order.id}`,
          icon: ListOrdered,
        });
      }
      for (const customer of customersQuery.data?.items ?? []) {
        list.push({
          id: `customer-${customer.id}`,
          label: customer.name,
          detail: plural(customer.orderCount, 'order'),
          group: 'Customers',
          href: `/customers/${customer.id}`,
          icon: BookUser,
        });
      }
    }

    return list;
  }, [availableCommands, customersQuery.data?.items, ordersQuery.data?.items, query, searchActive]);

  const activeIndex = results.length === 0 ? -1 : Math.min(rawIndex, results.length - 1);

  const close = () => {
    onOpenChange(false);
    setQuery('');
    setRawIndex(0);
  };

  const runItem = (item: PaletteResult) => {
    close();
    if (item.action === 'toggle-theme') {
      setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
      return;
    }
    if (item.href) router.push(item.href);
  };

  return (
    <Radix.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(true);
      }}
    >
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-50 bg-black/28 backdrop-blur-md" />
        <Radix.Content
          aria-describedby={undefined}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && results.length > 0) {
              event.preventDefault();
              setRawIndex((prev) => (prev + 1) % results.length);
            } else if (event.key === 'ArrowUp' && results.length > 0) {
              event.preventDefault();
              setRawIndex((prev) => (prev - 1 + results.length) % results.length);
            } else if (event.key === 'Enter' && activeIndex >= 0) {
              const chosen = results[activeIndex];
              if (chosen) {
                event.preventDefault();
                runItem(chosen);
              }
            }
          }}
          className="glass-elevated fixed top-[15dvh] left-1/2 z-50 grid w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-[24px] border"
        >
          <Radix.Title className="sr-only">Quick jump</Radix.Title>
          <div className="flex items-center gap-3 border-b px-5 py-3.5">
            <Search className="size-5 shrink-0 text-muted" aria-hidden />
            <input
              type="search"
              autoFocus
              aria-label="Jump to page or search CRM"
              placeholder="Spotlight — search pages, orders, customers…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setRawIndex(0);
              }}
              className="w-full bg-transparent text-base text-ink outline-none placeholder:text-muted"
            />
            {isSearchingEntities && (
              <LoaderCircle className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
            )}
            <kbd className="hidden rounded-full border bg-surface/75 px-2 py-0.5 text-[11px] font-medium text-muted sm:inline">
              ESC
            </kbd>
          </div>

          <div className="max-h-[min(56dvh,26rem)] overflow-y-auto p-2">
            {results.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted">
                {isSearchingEntities
                  ? 'Searching CRM records…'
                  : 'No matching pages, orders, or customers.'}
              </p>
            ) : (
              <ul role="listbox" aria-label="Matching commands" className="grid gap-0.5">
                {results.map((item, index) => {
                  const Icon =
                    item.action === 'toggle-theme'
                      ? resolvedTheme === 'dark'
                        ? Sun
                        : Moon
                      : item.icon;
                  const active = index === activeIndex;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setRawIndex(index)}
                        onClick={() => runItem(item)}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 rounded-[12px] px-3 py-2.5 text-left text-sm transition-colors',
                          active
                            ? 'bg-primary font-semibold text-on-primary shadow-xs'
                            : 'text-ink hover:bg-black/[0.045] dark:hover:bg-white/[0.06]',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Icon className="size-4 shrink-0" aria-hidden />
                          <span className="min-w-0">
                            <span className="block truncate">{item.label}</span>
                            {item.detail && (
                              <span
                                className={cn(
                                  'block truncate text-xs font-normal',
                                  active ? 'text-on-primary/85' : 'text-muted',
                                )}
                              >
                                {item.detail}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span
                            className={cn(
                              'text-[11px]',
                              active ? 'text-on-primary/80' : 'text-muted',
                            )}
                          >
                            {item.group}
                          </span>
                          {active && (
                            <CornerDownLeft className="size-3.5 text-on-primary" aria-hidden />
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-glass-subtle px-4 py-2 text-[11px] text-muted">
            <div className="flex items-center gap-3">
              <span>↑↓ Navigate</span>
              <span>↵ Open</span>
              <span>⌘\ Toggle sidebar</span>
              <span>Esc Close</span>
            </div>
            <span>Sales CRM</span>
          </div>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
