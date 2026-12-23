'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { addMonths } from '@crm/domain';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney } from '@/lib/format';
import { useSession } from '@/lib/session';
import { formatMonth } from '../agent-pay-parts';
import { PhoneHeader } from './shell';

type Month = ResponseOf<typeof api.agentPay.statement>['months'][number];

const MONTHS_SHOWN = 6;

/** A negative balance means the agent was paid more than earned: say so, never "owed -$x". */
const balanceText = (cents: number): string =>
  cents < 0 ? `Overpaid by ${formatMoney(-cents)}` : `Still owed: ${formatMoney(cents)}`;

/** What the agent earned and was paid, month by month, newest first. */
export function PayScreen() {
  const { agentId, today } = useSession();
  const to = today.slice(0, 7);
  const statement = useApi(
    api.agentPay.statement,
    {
      params: { id: agentId ?? '' },
      query: { from: addMonths(to, 1 - MONTHS_SHOWN), to },
    },
    { enabled: agentId !== null },
  );
  if (agentId === null) {
    return (
      <Empty
        title="No agent on this login"
        description="Pay shows here for a login that belongs to an agent."
        size="compact"
      />
    );
  }
  if (statement.isPending) return <Loading label="Reading your pay" />;
  if (statement.error) {
    return <ErrorNotice error={statement.error} onRetry={() => void statement.refetch()} />;
  }
  const months = [...statement.data.months].reverse();
  const current = months[0];
  return (
    <>
      <PhoneHeader title="Pay" about={current ? balanceText(current.closingCents) : undefined} />
      <ol className="grid gap-3">
        {months.map((month) => (
          <li key={month.month}>
            <MonthPay month={month} />
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">
        Earnings count in the month an order was installed, at the rates in force that day.
      </p>
    </>
  );
}

function MonthPay({ month }: { month: Month }) {
  const rows: [label: string, cents: number, sign: '' | '−'][] = [
    ['Owed at the start', month.openingCents, ''],
    ['Earned', month.earnedCents, ''],
    ['Taken back', month.clawbackCents, '−'],
    ['Adjustments', month.adjustmentCents, ''],
    ['Paid to you', month.paidCents, '−'],
  ];
  return (
    <section
      aria-label={formatMonth(month.month)}
      className="glass-panel grid gap-3 rounded-2xl border p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-bold">{formatMonth(month.month)}</h2>
        <span
          className={cn(
            'text-right font-bold tabular-nums',
            month.closingCents < 0 && 'text-critical',
          )}
        >
          {balanceText(month.closingCents)}
        </span>
      </div>
      <dl className="grid gap-1.5 text-sm">
        {rows
          .filter(([, cents], index) => index < 2 || cents !== 0)
          .map(([label, cents, sign]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-muted">{label}</dt>
              <dd className="tabular-nums">
                {sign && cents !== 0 ? sign : ''}
                {formatMoney(cents)}
              </dd>
            </div>
          ))}
      </dl>
      {month.payout && (
        <p className="border-t pt-2 text-sm text-good">
          {formatMoney(month.payout.paidCents)} paid on {formatDate(month.payout.paidOn)}
        </p>
      )}
    </section>
  );
}
