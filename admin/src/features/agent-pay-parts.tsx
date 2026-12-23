'use client';

import { api } from '@crm/contracts';
import { addMonths, isIsoMonth } from '@crm/domain';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { useAction } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import {
  formLevelError,
  MONEY_HINT,
  moneyField,
  optionalText,
  requiredText,
  showServerIssues,
  useDialogForm,
} from '@/lib/forms';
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

const paymentForm = z.object({
  amount: moneyField.refine((cents) => cents > 0, 'Enter what was paid.'),
  paidOn: z.iso.date('Pick the day it was paid.'),
  method: optionalText(50),
  reference: optionalText(191),
  note: optionalText(2000),
});
const PAYMENT_FIELDS = {
  amountCents: 'amount',
  paidOn: 'paidOn',
  method: 'method',
  reference: 'reference',
  note: 'note',
} as const;

/** Leaves out the optional fields that were left blank, as the API expects. */
const filled = <T extends Record<string, unknown>>(values: T) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)) as {
    [K in keyof T]: Exclude<T[K], null>;
  };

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
  return (
    <Dialog title={`Record a payment to ${agentName}`} open={open} onClose={onClose}>
      <PaymentForm
        agentId={agentId}
        agentName={agentName}
        onClose={onClose}
        defaultAmountCents={defaultAmountCents}
      />
    </Dialog>
  );
}

// The dialog mounts its content only while open, so each opening starts from the amount owed
// at that moment, and a refetch while it is open never clears what the user typed.
function PaymentForm({
  agentId,
  agentName,
  onClose,
  defaultAmountCents,
}: {
  agentId: string;
  agentName: string;
  onClose: () => void;
  defaultAmountCents?: number;
}) {
  const { today } = useSession();
  const { register, handleSubmit, setError, formState } = useDialogForm(paymentForm, {
    amount:
      defaultAmountCents !== undefined && defaultAmountCents > 0
        ? (defaultAmountCents / 100).toFixed(2)
        : '',
    paidOn: today,
    method: '',
    reference: '',
    note: '',
  });
  const { errors } = formState;
  const action = useAction(api.agentPay.recordPayment, ['agent-pay'], () => {
    onClose();
    toast.success(`Payment to ${agentName} recorded`);
  });
  const submit = handleSubmit(({ amount, method, reference, note, paidOn }) =>
    action.mutate(
      {
        request: {
          params: { id: agentId },
          body: { amountCents: amount, paidOn, ...filled({ method, reference, note }) },
        },
      },
      { onError: (error) => showServerIssues(error, setError, PAYMENT_FIELDS) },
    ),
  );

  return (
    <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
      <TextField
        label="Amount paid"
        inputMode="decimal"
        hint={MONEY_HINT}
        error={errors.amount?.message}
        {...register('amount')}
      />
      <TextField
        label="Paid on"
        type="date"
        max={today}
        hint="Counts in the month of this date."
        error={errors.paidOn?.message}
        {...register('paidOn')}
      />
      <TextField
        label="Method"
        placeholder="E-transfer, cheque, cash"
        maxLength={50}
        error={errors.method?.message}
        {...register('method')}
      />
      <TextField
        label="Reference"
        maxLength={191}
        error={errors.reference?.message}
        {...register('reference')}
      />
      <TextArea label="Note" maxLength={2000} error={errors.note?.message} {...register('note')} />
      <ErrorNotice error={formLevelError(action.error, PAYMENT_FIELDS)} />
      <Button type="submit" variant="primary" pending={action.isPending}>
        Record payment
      </Button>
    </form>
  );
}

const adjustmentForm = z.object({
  direction: z.enum(['add', 'take']),
  amount: moneyField.refine((cents) => cents > 0, 'Enter an amount above 0.'),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Pick a month.'),
  reason: requiredText(2000, 'Say why the amount changes.'),
});
const ADJUSTMENT_FIELDS = { amountCents: 'amount', month: 'month', reason: 'reason' } as const;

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
  return (
    <Dialog title={`Adjust what ${agentName} is owed`} open={open} onClose={onClose}>
      <AdjustmentForm agentId={agentId} month={month} onClose={onClose} />
    </Dialog>
  );
}

function AdjustmentForm({
  agentId,
  month,
  onClose,
}: {
  agentId: string;
  month: string;
  onClose: () => void;
}) {
  const { register, handleSubmit, setError, formState } = useDialogForm(adjustmentForm, {
    direction: 'add',
    amount: '',
    month,
    reason: '',
  });
  const { errors } = formState;
  const action = useAction(api.agentPay.addAdjustment, ['agent-pay'], () => {
    onClose();
    toast.success('Adjustment added');
  });
  const submit = handleSubmit(({ direction, amount, ...values }) =>
    action.mutate(
      {
        request: {
          params: { id: agentId },
          body: { ...values, amountCents: direction === 'take' ? -amount : amount },
        },
      },
      { onError: (error) => showServerIssues(error, setError, ADJUSTMENT_FIELDS) },
    ),
  );

  return (
    <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
      <SelectField
        label="Change"
        options={[
          ['add', 'Add to what the agent is owed'],
          ['take', 'Take away from what the agent is owed'],
        ]}
        {...register('direction')}
      />
      <TextField
        label="Amount"
        inputMode="decimal"
        hint={MONEY_HINT}
        error={errors.amount?.message}
        {...register('amount')}
      />
      <TextField
        label="Counts in"
        type="month"
        error={errors.month?.message}
        {...register('month')}
      />
      <TextArea
        label="Reason"
        hint="Kept with the entry and in the audit log."
        maxLength={2000}
        error={errors.reason?.message}
        {...register('reason')}
      />
      <ErrorNotice error={formLevelError(action.error, ADJUSTMENT_FIELDS)} />
      <Button type="submit" variant="primary" pending={action.isPending}>
        Add adjustment
      </Button>
    </form>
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
