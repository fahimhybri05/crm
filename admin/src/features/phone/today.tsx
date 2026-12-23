'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { shiftDate } from '@crm/domain';
import { LogOut, Monitor } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { useAction, useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, plural } from '@/lib/format';
import { useSession } from '@/lib/session';
import { PhoneHeader } from './shell';

type BoardOrder = ResponseOf<typeof api.orders.installBoard>['items'][number];

/** An agent sees the week; a login that sees every order sees today and tomorrow. */
const DAYS_AHEAD = { own: 6, other: 1 } as const;
/** Rows drawn on the phone; the full CRM's Installs page lists the rest. */
const SHOWN = 100;
const weekday = new Intl.DateTimeFormat('en-CA', { weekday: 'long', timeZone: 'UTC' });

function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === shiftDate(today, 1)) return 'Tomorrow';
  return weekday.format(new Date(`${date}T00:00:00Z`));
}

/** The week's installs as stops on one line, past-due ones first: what to chase before a visit. */
export function TodayScreen() {
  const { today, user, orderScope } = useSession();
  const daysAhead = orderScope === 'own' ? DAYS_AHEAD.own : DAYS_AHEAD.other;
  const board = useApi(api.orders.installBoard, {
    query: { from: today, to: shiftDate(today, daysAhead) },
  });
  const pastDue = (board.data?.pastDue ?? []).slice(0, SHOWN);
  const upcoming = (board.data?.items ?? []).slice(0, SHOWN - pastDue.length);
  const days = new Map<string, BoardOrder[]>();
  for (const order of upcoming) {
    const day = order.installDate;
    // The board lists only orders whose install date is in the range.
    if (day) days.set(day, [...(days.get(day) ?? []), order]);
  }
  const total = (board.data?.total ?? 0) + (board.data?.pastDueTotal ?? 0);
  const shown = pastDue.length + upcoming.length;
  const period = daysAhead === DAYS_AHEAD.own ? 'this week' : 'today and tomorrow';
  return (
    <>
      <PhoneHeader
        title="Installs"
        about={`${user.displayName}, ${period} from ${formatDate(today)}`}
        action={<SessionLinks />}
      />
      {board.isPending ? (
        <Loading label="Reading installs" />
      ) : board.error ? (
        <ErrorNotice error={board.error} onRetry={() => void board.refetch()} />
      ) : (
        <>
          {pastDue.length > 0 && (
            <Stops
              title="Past due"
              about={`${plural(board.data?.pastDueTotal ?? pastDue.length, 'order')} still open after the install date`}
              orders={pastDue}
              tone="critical"
              showDate
            />
          )}
          {[...days].map(([day, orders]) => (
            <Stops
              key={day}
              title={dayLabel(day, today)}
              about={`${formatDate(day)}, ${plural(orders.length, 'install')}`}
              orders={orders}
              tone={day === today ? 'service' : 'quiet'}
            />
          ))}
          {days.size === 0 && pastDue.length > 0 && (
            <p className="text-muted">No installs {period}.</p>
          )}
          {shown < total && (
            <p className="text-sm text-muted">
              Showing {shown} of {plural(total, 'order')}.{' '}
              <Link href="/installs" className="font-semibold text-primary">
                See them all in the full CRM
              </Link>
            </p>
          )}
          {shown === 0 && (
            <Empty
              title={`No installs ${period}`}
              description="Booked and scheduled orders show here on their install date."
              size="compact"
            />
          )}
        </>
      )}
    </>
  );
}

/** The full CRM and signing out, which the tab bar leaves out. */
function SessionLinks() {
  const signOut = useAction(api.auth.signOut, [], () => location.assign('/sign-in?to=phone'));
  const button =
    'grid size-11 place-items-center rounded-full text-muted transition-colors active:bg-selected';
  return (
    <div className="flex shrink-0">
      <Link href="/" className={button} aria-label="Open the full CRM" title="Open the full CRM">
        <Monitor className="size-5" aria-hidden />
      </Link>
      <button
        type="button"
        className={button}
        aria-label="Sign out"
        title="Sign out"
        disabled={signOut.isPending}
        onClick={() =>
          signOut.mutate(
            {},
            { onError: (error) => toast.error(`Not signed out: ${error.message}`) },
          )
        }
      >
        <LogOut className="size-5" aria-hidden />
      </button>
    </div>
  );
}

const WIRE = {
  critical: 'bg-critical',
  service: 'bg-service',
  quiet: 'bg-service/40',
} as const;

function Stops({
  title,
  about,
  orders,
  tone,
  showDate = false,
}: {
  title: string;
  about: string;
  orders: readonly BoardOrder[];
  tone: keyof typeof WIRE;
  showDate?: boolean;
}) {
  return (
    <section aria-label={title} className="grid gap-2">
      <div>
        <h2 className={cn('text-xl font-bold', tone === 'critical' && 'text-critical')}>{title}</h2>
        <p className="text-sm text-muted">{about}</p>
      </div>
      <div className="relative pl-6">
        <span
          aria-hidden
          className={cn('absolute top-3 bottom-3 left-[7px] w-1 rounded-full', WIRE[tone])}
        />
        <ol className="grid gap-2">
          {orders.map((order) => (
            <li key={order.id} className="relative">
              <span
                aria-hidden
                className={cn(
                  'absolute top-4 -left-6 size-[18px] rounded-full border-4 border-[var(--ground)]',
                  WIRE[tone],
                )}
              />
              <OrderRow order={order} date={showDate ? order.installDate : null} />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** One order as a tappable row: who, what, and where it stands. */
export function OrderRow({
  order,
  date,
}: {
  order: BoardOrder;
  /** Shown under the products when set. */
  date: string | null;
}) {
  return (
    <Link
      href={`/m/orders/${order.id}`}
      className="glass-panel grid gap-1 rounded-2xl border px-4 py-3 active:scale-[0.99]"
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate text-[1.0625rem] font-semibold">{order.customer.name}</span>
        <span className="shrink-0 text-sm text-muted">{order.status.name}</span>
      </span>
      <span className="truncate text-sm text-muted">
        {order.products.map((product) => product.name).join(', ') || 'No products yet'}
      </span>
      {date && <span className="text-sm text-muted">Install {formatDate(date)}</span>}
    </Link>
  );
}
