'use client';

import { api } from '@crm/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ErrorNotice } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { formatMoney, formatNumber, plural } from '@/lib/format';
import { useSession } from '@/lib/session';

/**
 * What needs attention today, per role (spec §10.1). Each card shows only when the user holds the
 * permission its endpoint needs, so an employee without commission access never asks for money.
 * The figures come from the same endpoints as the pages they link to, so they always agree.
 */
export function TodayStrip() {
  const { can, agentId } = useSession();
  const cards = [
    can('orders.view') && <InstallsCard key="installs" />,
    can('leads.view') && <LeadsCard key="leads" />,
    can('commission.view_dealer') && <MonthCard key="month" />,
    agentId && can('commission.view_own') && <OwnPayCard key="pay" agentId={agentId} />,
  ].filter(Boolean);
  if (cards.length === 0) return null;
  return (
    <section aria-label="Today" className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
      {cards}
    </section>
  );
}

function Card({
  title,
  href,
  linkLabel,
  children,
}: {
  title: string;
  href: string;
  linkLabel: string;
  children: ReactNode;
}) {
  return (
    <article className="glass-panel flex flex-col gap-3 rounded-[22px] p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base">{title}</h2>
        <Link href={href} className="text-xs font-medium text-primary hover:underline">
          {linkLabel}
        </Link>
      </div>
      {children}
    </article>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: 'alert' }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd
        className={
          tone === 'alert' ? 'text-xl font-semibold text-critical' : 'text-xl font-semibold'
        }
      >
        {value}
      </dd>
    </div>
  );
}

const Waiting = () => (
  <p className="text-sm text-muted" aria-live="polite">
    Loading…
  </p>
);

function InstallsCard() {
  // Counted on the server for its own business today, so a tab left open past midnight moves on.
  const query = useApi(api.orders.installCounts, {}, { refetchInterval: 5 * 60_000 });
  return (
    <Card title="Installs still to do" href="/installs" linkLabel="Install board">
      {query.error ? (
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Waiting />
      ) : (
        <dl className="grid grid-cols-3 gap-3">
          <Figure label="Today" value={formatNumber(query.data.todayCount)} />
          <Figure label="Tomorrow" value={formatNumber(query.data.tomorrowCount)} />
          <Figure
            label="Past due"
            value={formatNumber(query.data.pastDue)}
            tone={query.data.pastDue > 0 ? 'alert' : undefined}
          />
        </dl>
      )}
    </Card>
  );
}

function LeadsCard() {
  const query = useApi(api.leads.counts, {}, { refetchInterval: 60_000 });
  return (
    <Card title="Leads waiting" href="/leads" linkLabel="Leads inbox">
      {query.error ? (
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Waiting />
      ) : (
        <dl className="grid grid-cols-3 gap-3">
          <Figure label="New" value={formatNumber(query.data.new)} />
          <Figure label="Follow up today" value={formatNumber(query.data.dueToday)} />
          <Figure
            label="Overdue"
            value={formatNumber(query.data.overdue)}
            tone={query.data.overdue > 0 ? 'alert' : undefined}
          />
        </dl>
      )}
    </Card>
  );
}

const TOP_AGENTS = 5;

function MonthCard() {
  const { today, orderScope } = useSession();
  const month = today.slice(0, 7);
  // The heaviest read of the row: the month changes slowly, so it is not re-read on every focus.
  const query = useApi(api.commission.month, { params: { month } }, { staleTime: 5 * 60_000 });
  const data = query.data;
  const progress =
    data?.nextTierAt != null && data.nextTierAt > 0
      ? Math.min(100, (data.installCount / data.nextTierAt) * 100)
      : 0;
  // The table is left out for users who see only some orders, so the row stays about their work.
  // The API still sends every agent to holders of commission.view_dealer, who may read it.
  const top =
    data && orderScope === 'all'
      ? [...data.agents].sort((a, b) => b.orders - a.orders).slice(0, TOP_AGENTS)
      : [];
  return (
    <Card title="This month's commission" href="/commission/month" linkLabel="Commission month">
      {query.error ? (
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      ) : !data ? (
        <Waiting />
      ) : (
        <>
          <div className="grid gap-1.5">
            <p className="text-sm">
              Tier {data.tier}
              {data.tierIsFinal ? ', final' : ', provisional'} ·{' '}
              {plural(data.installCount, 'install')}
              {data.nextTierAt !== null
                ? `, ${formatNumber(Math.max(0, data.nextTierAt - data.installCount))} to tier ${data.tier + 1}`
                : data.tierIsFinal
                  ? ''
                  : ', top tier'}
            </p>
            {data.nextTierAt !== null && (
              <div
                role="progressbar"
                aria-label={`Progress to tier ${data.tier + 1}`}
                aria-valuemin={0}
                aria-valuemax={data.nextTierAt}
                aria-valuenow={Math.min(data.installCount, data.nextTierAt)}
                className="h-1.5 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.1]"
              >
                <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
          <dl className="grid grid-cols-3 gap-3">
            <Figure label="Dealer" value={formatMoney(data.dealerCents)} />
            <Figure label="Agent payouts" value={formatMoney(data.agentCents)} />
            <Figure label="Kept" value={formatMoney(data.keptCents)} />
          </dl>
          {data.rateMissingLines > 0 && (
            <Link href="/commission/month" className="text-sm font-medium text-critical">
              {plural(data.rateMissingLines, 'line')} without a rate
            </Link>
          )}
          {top.length > 0 && (
            <table className="w-full text-sm">
              <caption className="sr-only">Top agents by installs this month</caption>
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="font-medium">Top agents</th>
                  <th className="text-right font-medium">Installs</th>
                  <th className="text-right font-medium">Payout</th>
                </tr>
              </thead>
              <tbody>
                {top.map((row) => (
                  <tr key={row.agent.id}>
                    <td className="truncate py-0.5">
                      {row.agent.name}
                      {row.inactive && <span className="ml-1 text-muted">(inactive)</span>}
                    </td>
                    <td className="py-0.5 text-right">{formatNumber(row.orders)}</td>
                    <td className="py-0.5 text-right">
                      {row.earnsPayout ? formatMoney(row.agentCents) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </Card>
  );
}

function OwnPayCard({ agentId }: { agentId: string }) {
  const { today } = useSession();
  const month = today.slice(0, 7);
  const query = useApi(api.agentPay.statement, {
    params: { id: agentId },
    query: { from: month, to: month },
  });
  const current = query.data?.months.at(-1);
  return (
    <Card title="Your pay this month" href={`/agent-pay/${agentId}`} linkLabel="Pay statement">
      {query.error ? (
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Waiting />
      ) : !current ? (
        <p className="text-sm text-muted">No pay recorded for this month.</p>
      ) : (
        <dl className="grid grid-cols-3 gap-3">
          <Figure label="Earned" value={formatMoney(current.earnedCents)} />
          <Figure
            label="Taken back"
            value={formatMoney(current.clawbackCents)}
            tone={current.clawbackCents > 0 ? 'alert' : undefined}
          />
          <Figure label="Still owed" value={formatMoney(current.closingCents)} />
        </dl>
      )}
    </Card>
  );
}
