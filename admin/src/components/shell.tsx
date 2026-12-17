'use client';

import { api } from '@crm/contracts';
import type { Permission } from '@crm/domain';
import {
  BadgeDollarSign,
  BookUser,
  ChartNoAxesColumn,
  CircleAlert,
  FileUp,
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
import { useState, type ReactNode } from 'react';
import { useAction, useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session';

interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
}

const GROUPS: readonly (readonly Item[])[] = [
  [
    { href: '/', label: 'Dashboard', icon: ChartNoAxesColumn, permission: 'reports.view' },
    { href: '/orders', label: 'Orders', icon: ListOrdered, permission: 'orders.view' },
    { href: '/commission', label: 'Commission', icon: BadgeDollarSign, permission: 'payouts.view' },
    { href: '/exceptions', label: 'Exceptions', icon: CircleAlert, permission: 'exceptions.view' },
    { href: '/customers', label: 'Customers', icon: BookUser, permission: 'customers.view' },
    { href: '/imports', label: 'Imports', icon: FileUp, permission: 'imports.upload' },
  ],
  [
    { href: '/team', label: 'Agents and sources', icon: Users, permission: 'reference.manage' },
    { href: '/products', label: 'Products', icon: Package, permission: 'reference.manage' },
    { href: '/rules', label: 'Business rules', icon: Settings2, permission: 'policies.manage' },
    { href: '/users', label: 'Users', icon: UserCog, permission: 'users.manage' },
    { href: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.view' },
  ],
];

export function Shell({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <div className="md:grid md:grid-cols-[14.5rem_1fr]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-raised focus:p-2"
      >
        Skip to content
      </a>
      <aside className="border-b bg-surface md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:border-r md:border-b-0">
        <div className="flex items-center justify-between px-5 py-4">
          <Link href="/" className="text-lg font-bold">
            Sales CRM
          </Link>
          <button
            type="button"
            className="rounded p-1.5 md:hidden"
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
            isOpen ? 'flex' : 'hidden',
          )}
        >
          <Navigation onNavigate={() => setOpen(false)} />
          <UserMenu />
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
    <nav aria-label="Main" className="grid gap-4 px-3 pb-4">
      {GROUPS.map((group, index) => {
        const items = group.filter((item) => can(item.permission));
        return (
          items.length > 0 && (
            <ul key={index} className={cn('grid gap-0.5', index > 0 && 'border-t pt-4')}>
              {items.map(({ href, label, icon: Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    aria-current={isCurrent(href) ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-2.5 rounded-md px-2.5 py-2 hover:bg-ground',
                      isCurrent(href) && 'bg-selected font-semibold text-primary',
                    )}
                  >
                    <Icon className="size-4.5" aria-hidden />
                    {label}
                    {href === '/exceptions' && open > 0 && (
                      <span className="ml-auto text-sm font-medium text-muted">{open}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )
        );
      })}
    </nav>
  );
}

function UserMenu() {
  const { user } = useSession();
  const { resolvedTheme, setTheme } = useTheme();
  const signOut = useAction(api.auth.signOut, [], () => location.assign('/sign-in'));
  const button = 'rounded-md p-2 text-muted hover:bg-ground';
  return (
    <div className="flex items-center gap-1 border-t px-3 py-3">
      <Link href="/account" className="mr-auto min-w-0 rounded-md px-2.5 py-1 hover:bg-ground">
        <span className="block truncate font-medium">{user.displayName}</span>
        <span className="block truncate text-sm text-muted">Your account</span>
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
