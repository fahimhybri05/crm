'use client';

import { api } from '@crm/contracts';
import { addMonths, isIsoMonth } from '@crm/domain';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { useAction } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney, parseCents } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';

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
  compact = false,
  className,
  onChange,
}: {
  month: string;
  max: string;
  compact?: boolean;
  className?: string;
  onChange: (month: string) => void;
}) {
  return (
    <TextField
      label="Month"
      compact={compact}
      type="month"
      className={cn(compact ? 'w-36 sm:w-40' : 'w-44', className)}
      value={month}
      max={max}
      required
      onChange={(event) => {
        if (isIsoMonth(event.target.value)) onChange(event.target.value);
      }}
    />
  );
}

/** Compact previous / picker / next month switcher with a quick jump back to the current month. */
export function MonthNavigator({
  month,
  current,
  previous,
  next,
  onChange,
}: {
  month: string;
  current: string;
  previous: string;
  next: string;
  onChange: (month: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        variant="secondary"
        className="h-9 px-2.5"
        aria-label="Previous month"
        title="Previous month"
        onClick={() => onChange(previous)}
      >
        <ChevronLeft aria-hidden />
      </Button>
      <MonthField compact month={month} max={current} onChange={onChange} />
      <Button
        variant="secondary"
        className="h-9 px-2.5"
        aria-label="Next month"
        title="Next month"
        disabled={month >= current}
        onClick={() => onChange(next)}
      >
        <ChevronRight aria-hidden />
      </Button>
      {month < current && (
        <Button variant="quiet" className="h-9 px-2.5 text-xs" onClick={() => onChange(current)}>
          This month
        </Button>
      )}
    </div>
  );
}

/** Right-aligned money in tabular figures with optional sign and warning coloring. */
export function Money({
  cents,
  strong = false,
  warnPositive = false,
  showSign = false,
}: {
  cents: number;
  strong?: boolean;
  warnPositive?: boolean;
  showSign?: boolean;
}) {
  const formatted = showSign && cents > 0 ? `+${formatMoney(cents)}` : formatMoney(cents);
  return (
    <span
      className={cn(
        'whitespace-nowrap tabular-nums',
        strong && 'font-semibold',
        cents < 0 && 'text-critical',
        warnPositive && cents > 0 && 'text-critical',
        showSign && cents > 0 && 'text-good',
        cents === 0 && !strong && 'text-muted',
      )}
    >
      {formatted}
    </span>
  );
}

const MONEY_PATTERN = '^\\$?\\d{1,3}(,?\\d{3})*(\\.\\d{1,2})?$';
const MONEY_HINT = 'In dollars, for example 125 or 125.50.';

/** Reads a dollar field that the browser has already checked against MONEY_PATTERN. */
const centsOf = (value: string | undefined): number => parseCents(value ?? '') ?? 0;

export function PaymentModal({
  agentId,
  agentName,
  open,
  onClose,
  defaultAmountCents,
}: {
  agentId: string;
  agentName: string;
  open: boolean;
  onClose: () => void;
  defaultAmountCents?: number;
}) {
  const { today } = useSession();
  const action = useAction(api.agentPay.recordPayment, ['agent-pay'], () => {
    onClose();
    toast.success(`Payment to ${agentName} recorded`);
  });
  const close = () => {
    action.reset();
    onClose();
  };
  const defaultAmount =
    defaultAmountCents !== undefined && defaultAmountCents > 0
      ? (defaultAmountCents / 100).toFixed(2)
      : undefined;

  return (
    <Dialog title={`Record a payment to ${agentName}`} open={open} onClose={close}>
      <form
        key={`${agentId}-${defaultAmount ?? 'blank'}`}
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const read = (name: string) => String(form.get(name) ?? '').trim() || undefined;
          action.mutate({
            request: {
              params: { id: agentId },
              body: {
                amountCents: centsOf(read('amount')),
                paidOn: read('paidOn') ?? today,
                ...(read('method') && { method: read('method') }),
                ...(read('reference') && { reference: read('reference') }),
                ...(read('note') && { note: read('note') }),
              },
            },
          });
        }}
      >
        <TextField
          label="Amount paid"
          name="amount"
          defaultValue={defaultAmount}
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
          hint="Counts in the month of this date."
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
        <ErrorNotice error={action.error} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          Record payment
        </Button>
      </form>
    </Dialog>
  );
}

export function AdjustmentModal({
  agentId,
  agentName,
  month,
  open,
  onClose,
}: {
  agentId: string;
  agentName: string;
  month: string;
  open: boolean;
  onClose: () => void;
}) {
  const action = useAction(api.agentPay.addAdjustment, ['agent-pay'], () => {
    onClose();
    toast.success('Adjustment added');
  });
  const close = () => {
    action.reset();
    onClose();
  };

  return (
    <Dialog title={`Adjust what ${agentName} is owed`} open={open} onClose={close}>
      <form
        key={`${agentId}-${month}`}
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const read = (name: string) => String(form.get(name) ?? '').trim() || undefined;
          const cents = centsOf(read('amount'));
          action.mutate({
            request: {
              params: { id: agentId },
              body: {
                amountCents: read('direction') === 'take' ? -cents : cents,
                reason: read('reason') ?? '',
                month: read('month') ?? month,
              },
            },
          });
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
        <ErrorNotice error={action.error} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          Add adjustment
        </Button>
      </form>
    </Dialog>
  );
}

export function PaymentDialog({
  agentId,
  agentName,
  defaultAmountCents,
}: {
  agentId: string;
  agentName: string;
  defaultAmountCents?: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        Record payment
      </Button>
      <PaymentModal
        agentId={agentId}
        agentName={agentName}
        open={open}
        onClose={() => setOpen(false)}
        defaultAmountCents={defaultAmountCents}
      />
    </>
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
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="quiet" onClick={() => setOpen(true)}>
        Add adjustment
      </Button>
      <AdjustmentModal
        agentId={agentId}
        agentName={agentName}
        month={month}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

export { MONEY_HINT, MONEY_PATTERN, centsOf };
