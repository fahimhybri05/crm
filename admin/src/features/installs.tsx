'use client';

import { api } from '@crm/contracts';
import { Printer } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { LineStatus } from '@/components/line-status';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading, Notice, Tag } from '@/components/ui/feedback';
import { SelectField, TextField, type Option } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatNumber, plural, shiftDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { orderTypeLabel, SavedViews } from './order-board-tools';
import type { OrderRow } from './orders-table';

const RANGES: Option[] = [
  ['today', 'Today'],
  ['tomorrow', 'Tomorrow'],
  ['week', 'Next 7 days'],
  ['date', 'A day'],
];
const GROUPS: Option[] = [
  ['none', 'By day only'],
  ['product', 'By day and product'],
  ['agent', 'By day and agent'],
];
const URL_KEYS = ['range', 'date', 'group'] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const weekday = new Intl.DateTimeFormat('en-CA', { weekday: 'long', timeZone: 'UTC' });
const dayOfMonth = new Intl.DateTimeFormat('en-CA', { day: 'numeric', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('en-CA', { month: 'short', timeZone: 'UTC' });
const at = (date: string) => new Date(`${date}T00:00:00Z`);

/** The orders to install, day by day, for whoever plans the technicians' visits. Prints as a run sheet. */
export function InstallsPage() {
  const { today } = useSession();
  const { values, set } = useFilters(URL_KEYS);
  const range = RANGES.some(([value]) => value === values.range) ? values.range : 'today';
  const group = GROUPS.some(([value]) => value === values.group) ? values.group : 'none';
  const picked = values.date && ISO_DATE.test(values.date) ? values.date : today;
  const [from, to] =
    range === 'tomorrow'
      ? [shiftDate(today, 1), shiftDate(today, 1)]
      : range === 'week'
        ? [today, shiftDate(today, 6)]
        : range === 'date'
          ? [picked, picked]
          : [today, today];
  const board = useApi(api.orders.installBoard, { query: { from, to } });
  const viewQuery = new URLSearchParams(
    URL_KEYS.flatMap((name) => (values[name] ? [[name, values[name]]] : [])),
  ).toString();

  const days = useMemo(() => {
    const byDay = new Map<string, OrderRow[]>();
    for (const order of board.data?.items ?? []) {
      const day = order.installDate ?? '';
      byDay.set(day, [...(byDay.get(day) ?? []), order]);
    }
    return [...byDay.entries()];
  }, [board.data]);

  const total = board.data?.total ?? 0;
  const listed = board.data?.items.length ?? 0;
  const pastDue = board.data?.pastDue ?? [];
  const pastDueTotal = board.data?.pastDueTotal ?? 0;

  return (
    <Page
      title="Installs"
      about={
        from === to
          ? `${plural(total, 'install')} on ${formatDate(from)}.`
          : `${plural(total, 'install')} from ${formatDate(from)} to ${formatDate(to)}.`
      }
      actions={
        <div className="flex flex-wrap items-end gap-2 print:hidden">
          <SavedViews
            page="installs"
            query={viewQuery}
            onApply={(query) => {
              const next = new URLSearchParams(query);
              set(Object.fromEntries(URL_KEYS.map((name) => [name, next.get(name) ?? ''])));
            }}
          />
          <Button className="h-8 px-2.5 text-xs" onClick={() => window.print()}>
            <Printer aria-hidden />
            Print
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div role="group" aria-label="Days to show" className="flex gap-1 rounded-full border p-1">
          {RANGES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={range === value}
              onClick={() => set({ range: value === 'today' ? '' : value })}
              className={cn(
                'rounded-full px-3 py-1 text-sm transition-colors',
                range === value ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {range === 'date' && (
          <TextField
            label="Day"
            compact
            type="date"
            className="w-44"
            value={picked}
            onChange={(event) => set({ date: event.target.value })}
          />
        )}
        <SelectField
          label="Group"
          compact
          className="w-52"
          options={GROUPS}
          value={group}
          onChange={(event) =>
            set({ group: event.target.value === 'none' ? '' : event.target.value })
          }
        />
      </div>

      <ErrorNotice error={board.error} onRetry={() => void board.refetch()} />

      {pastDue.length > 0 && (
        <Panel
          title={`Past due: ${formatNumber(pastDueTotal)}`}
          description="Still open after their install date. Move them to a new date, or mark them installed or cancelled."
        >
          <OrderLines orders={pastDue} showDate />
        </Panel>
      )}

      {(listed < total || pastDue.length < pastDueTotal) && (
        <Notice>
          Only the first {formatNumber(listed)} installs and {formatNumber(pastDue.length)} past-due
          orders are listed. Pick fewer days to see them all.
        </Notice>
      )}

      {board.isPending ? (
        <Loading label="Loading installs" />
      ) : !board.isSuccess ? null : days.length === 0 ? (
        <Panel>
          <Empty
            illustration="no-data"
            title={from === to ? 'No installs on this day' : 'No installs on these days'}
            description="Orders show here once they are booked or scheduled with an install date."
          />
        </Panel>
      ) : (
        <ol className="grid gap-4">
          {days.map(([day, orders]) => (
            <li
              key={day}
              className="glass-panel grid gap-4 rounded-[22px] border p-4 break-inside-avoid sm:grid-cols-[6.5rem_1fr] md:p-5"
            >
              <div className="flex items-baseline gap-2 sm:grid sm:content-start sm:gap-0">
                <span className="text-4xl leading-none font-semibold tabular-nums">
                  {dayOfMonth.format(at(day))}
                </span>
                <span className="text-sm text-muted">
                  {monthName.format(at(day))}, {weekday.format(at(day))}
                </span>
                {day === today && (
                  <span className="mt-1.5 w-fit">
                    <Tag tone="good">Today</Tag>
                  </span>
                )}
                <span className="text-sm text-muted sm:mt-2">
                  {plural(orders.length, 'install')}
                </span>
              </div>
              <GroupedLines orders={orders} group={group as 'none' | 'product' | 'agent'} />
            </li>
          ))}
        </ol>
      )}
    </Page>
  );
}

function GroupedLines({
  orders,
  group,
}: {
  orders: readonly OrderRow[];
  group: 'none' | 'product' | 'agent';
}) {
  if (group === 'none') return <OrderLines orders={orders} />;
  const groups = new Map<string, OrderRow[]>();
  for (const order of orders) {
    const keys =
      group === 'agent'
        ? [order.agent.name]
        : order.products.length > 0
          ? order.products.map((product) => product.name)
          : ['No product'];
    for (const key of keys) groups.set(key, [...(groups.get(key) ?? []), order]);
  }
  return (
    <div className="grid gap-4">
      {[...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, items]) => (
          <section key={name} className="grid gap-1.5" aria-label={name}>
            <h3 className="text-sm font-semibold">
              {name} <span className="font-normal text-muted">({formatNumber(items.length)})</span>
            </h3>
            <OrderLines orders={items} />
          </section>
        ))}
    </div>
  );
}

function OrderLines({
  orders,
  showDate = false,
}: {
  orders: readonly OrderRow[];
  showDate?: boolean;
}) {
  return (
    <ul className="divide-y rounded-xl border bg-surface/60">
      {orders.map((order) => (
        <li
          key={order.id}
          className="grid gap-x-4 gap-y-1 px-3 py-2.5 break-inside-avoid sm:grid-cols-[minmax(12rem,1.4fr)_1.4fr_1fr_auto] sm:items-center"
        >
          <div className="min-w-0">
            <Link
              href={`/orders/${order.id}`}
              className="font-semibold text-primary underline-offset-2 hover:underline print:text-ink"
            >
              {order.customer.name || 'No name'}
            </Link>
            <div className="text-sm text-muted">
              {order.accountNumber ?? order.orderNumber ?? 'No account number'}
              {order.province && `, ${order.province}`}
            </div>
          </div>
          <div className="min-w-0 text-sm">
            <span className="line-clamp-2">
              {order.products.map((product) => product.name).join(', ') || 'No product'}
            </span>
            <span className="text-muted">{orderTypeLabel(order.orderType)}</span>
          </div>
          <div className="text-sm">
            {order.agent.name}
            {showDate && <div className="text-critical">Due {formatDate(order.installDate)}</div>}
            {order.assignedEmployee && (
              <div className="text-muted">Follow-up: {order.assignedEmployee.name}</div>
            )}
          </div>
          <LineStatus
            service={order.serviceStatus}
            commission={order.commissionStatus}
            label={order.status.name}
          />
        </li>
      ))}
    </ul>
  );
}
