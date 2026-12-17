'use client';

import { api } from '@crm/contracts';
import { addMonths, isIsoMonth } from '@crm/domain';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { formatMoney, parseCents } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { RecordDialog } from './record-dialog';

const MONTH_NAMES = new Intl.DateTimeFormat('en-CA', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const SHORT_MONTH = new Intl.DateTimeFormat('en-CA', {
  month: 'short',
  year: '2-digit',
  timeZone: 'UTC',
});

export const formatMonth = (month: string): string =>
  MONTH_NAMES.format(new Date(`${month}-01T00:00:00Z`));
export const formatShortMonth = (month: string): string =>
  SHORT_MONTH.format(new Date(`${month}-01T00:00:00Z`));

const MONTH_KEYS = ['month'] as const;

/** The month in the address, or the business's current month. */
export function useMonth() {
  const { today } = useSession();
  const { values, set } = useFilters(MONTH_KEYS);
  const current = today.slice(0, 7);
  const month = values.month && isIsoMonth(values.month) ? values.month : current;
  return {
    month,
    current,
    setMonth: (next: string) => set({ month: next === current ? '' : next }),
    previous: addMonths(month, -1),
    next: addMonths(month, 1),
  };
}

export function MonthField({
  month,
  max,
  onChange,
}: {
  month: string;
  max: string;
  onChange: (month: string) => void;
}) {
  return (
    <TextField
      label="Month"
      type="month"
      className="w-44"
      value={month}
      max={max}
      required
      onChange={(event) => {
        if (isIsoMonth(event.target.value)) onChange(event.target.value);
      }}
    />
  );
}

/** Right-aligned money in tabular figures; negative amounts in the critical color. */
export function Money({ cents, strong = false }: { cents: number; strong?: boolean }) {
  return (
    <span
      className={cn(
        'tabular-nums whitespace-nowrap',
        strong && 'font-semibold',
        cents < 0 && 'text-critical',
        cents === 0 && !strong && 'text-muted',
      )}
    >
      {formatMoney(cents)}
    </span>
  );
}

const MONEY_PATTERN = '^\\$?\\d{1,3}(,?\\d{3})*(\\.\\d{1,2})?$';
const MONEY_HINT = 'In dollars, for example 125 or 125.50.';

/** Reads a dollar field that the browser has already checked against MONEY_PATTERN. */
const centsOf = (value: string | undefined): number => parseCents(value ?? '') ?? 0;

export function PaymentDialog({ agentId, agentName }: { agentId: string; agentName: string }) {
  const { today } = useSession();
  return (
    <RecordDialog
      endpoint={api.agentPay.recordPayment}
      variant="primary"
      button="Record payment"
      title={`Record a payment to ${agentName}`}
      done={`Payment to ${agentName} recorded`}
      save="Record payment"
      toRequest={(read) => ({
        params: { id: agentId },
        body: {
          amountCents: centsOf(read('amount')),
          paidOn: read('paidOn') ?? today,
          ...(read('method') && { method: read('method') }),
          ...(read('reference') && { reference: read('reference') }),
          ...(read('note') && { note: read('note') }),
        },
      })}
    >
      <TextField
        label="Amount paid"
        name="amount"
        inputMode="decimal"
        pattern={MONEY_PATTERN}
        hint={MONEY_HINT}
        required
      />
      <TextField
        label="Paid on"
        name="paidOn"
        type="date"
        max={today}
        defaultValue={today}
        required
      />
      <TextField
        label="Method"
        name="method"
        placeholder="E-transfer, cheque, cash"
        maxLength={50}
      />
      <TextField label="Reference" name="reference" maxLength={191} />
      <TextArea label="Note" name="note" maxLength={2000} />
    </RecordDialog>
  );
}

export function AdjustmentDialog({
  agentId,
  agentName,
  month,
}: {
  agentId: string;
  agentName: string;
  month: string;
}) {
  return (
    <RecordDialog
      endpoint={api.agentPay.addAdjustment}
      button="Add adjustment"
      variant="quiet"
      title={`Adjust what ${agentName} is owed`}
      done="Adjustment added"
      save="Add adjustment"
      toRequest={(read) => {
        const cents = centsOf(read('amount'));
        return {
          params: { id: agentId },
          body: {
            amountCents: read('direction') === 'take' ? -cents : cents,
            reason: read('reason') ?? '',
            month: read('month') ?? month,
          },
        };
      }}
    >
      <SelectField
        label="Change"
        name="direction"
        options={[
          ['add', 'Add to what the agent is owed'],
          ['take', 'Take away from what the agent is owed'],
        ]}
      />
      <TextField
        label="Amount"
        name="amount"
        inputMode="decimal"
        pattern={MONEY_PATTERN}
        hint={MONEY_HINT}
        required
      />
      <TextField label="Counts in" name="month" type="month" defaultValue={month} required />
      <TextArea
        label="Reason"
        name="reason"
        hint="Kept with the entry and in the audit log."
        maxLength={2000}
        required
      />
    </RecordDialog>
  );
}

export { MONEY_HINT, MONEY_PATTERN, centsOf };
