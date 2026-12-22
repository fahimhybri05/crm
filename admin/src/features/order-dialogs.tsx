'use client';

import { api } from '@crm/contracts';
import { COMMISSION_STATUSES, type CommissionStatus } from '@crm/domain';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { COMMISSION_LABELS, serviceLabel } from '@/components/line-status';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/feedback';
import { CheckField, SelectField, TextArea, TextField } from '@/components/ui/field';
import { useAction } from '@/lib/api';
import { parseCents } from '@/lib/format';
import { useAssignableOptions, useOrderStatuses, useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import type { Order } from './order';
import { ORDER_TYPE_OPTIONS } from './order-board-tools';

interface FormProps {
  order: Order;
  onClose: () => void;
}
type DialogProps = FormProps & { open: boolean };
const REFRESH = ['orders', 'payouts', 'exceptions', 'reports', 'customers'];

/** Text from a form, or undefined when the field is empty. */
const read = (form: FormData, name: string): string | undefined =>
  String(form.get(name) ?? '').trim() || undefined;

/** Today means now. An earlier day means midday in Canada, so time zones cannot shift the date. */
const momentOf = (date: string | undefined, today: string): string | undefined =>
  date && date < today ? `${date}T18:00:00.000Z` : undefined;

function useStatusChoice<S extends string>(allowed: readonly S[], all: readonly S[], current: S) {
  const { can } = useSession();
  const [force, setForce] = useState(allowed.length === 0);
  const [chosen, setChosen] = useState<S>();
  const choices = force ? all.filter((status) => status !== current) : allowed;
  const to = chosen && choices.includes(chosen) ? chosen : choices[0];
  return { canForce: can('orders.override'), force, setForce, choices, to, setChosen };
}

function ForceField({ force, setForce }: { force: boolean; setForce: (force: boolean) => void }) {
  return (
    <CheckField
      label="Allow any status, to correct a mistake"
      checked={force}
      onChange={(event) => setForce(event.target.checked)}
    />
  );
}

const reasonHint = (force: boolean) =>
  force ? 'Required. It is kept in the history and the audit log.' : 'Optional.';

export function TransitionDialog({ open, ...props }: DialogProps) {
  return (
    <Dialog
      title={`Change status for ${props.order.customer.name}`}
      open={open}
      onClose={props.onClose}
    >
      <TransitionForm {...props} />
    </Dialog>
  );
}

function TransitionForm({ order, onClose }: FormProps) {
  const { today } = useSession();
  const statuses = useOrderStatuses();
  // Steps marked as needing override appear only once "allow any status" is on.
  const normal = order.allowedStatuses
    .filter((status) => !status.needsOverride)
    .map((status) => status.id);
  const active = statuses.items.filter((status) => status.active).map((status) => status.id);
  const { canForce, force, setForce, choices, to, setChosen } = useStatusChoice<string>(
    normal,
    active,
    order.status.id,
  );
  const nameOf = (id: string) =>
    statuses.items.find((status) => status.id === id)?.name ??
    order.allowedStatuses.find((status) => status.id === id)?.name ??
    '';
  const target =
    statuses.items.find((status) => status.id === to) ??
    order.allowedStatuses.find((status) => status.id === to);
  const stage = target?.stage;
  const isCancel = stage === 'cancelled' || stage === 'disconnected';
  const save = useAction(api.orders.transition, REFRESH, () => {
    toast.success('Status updated');
    onClose();
  });
  const needsInstallDate = stage === 'scheduled' || stage === 'installed';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!to) return;
    const form = new FormData(event.currentTarget);
    save.mutate({
      request: {
        params: { id: order.id },
        body: {
          toStatusId: to,
          force,
          installDate: needsInstallDate ? read(form, 'installDate') : undefined,
          reason: read(form, 'reason'),
        },
      },
    });
  };
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <SelectField
        label="New status"
        options={choices.map((id) => [id, nameOf(id)] as const)}
        value={to ?? ''}
        onChange={(event) => setChosen(event.target.value)}
        hint={
          choices.length === 0
            ? `${order.status.name} has no next status.${canForce ? ' Allow any status to correct a mistake.' : ''}`
            : stage && stage !== order.serviceStatus
              ? `Service becomes ${serviceLabel(stage).toLowerCase()}.`
              : undefined
        }
      />
      {needsInstallDate && (
        <TextField
          label="Install date"
          name="installDate"
          type="date"
          min={order.saleDate}
          max={stage === 'installed' ? today : undefined}
          defaultValue={order.installDate ?? undefined}
          required
        />
      )}
      <TextArea label="Reason" name="reason" required={force} hint={reasonHint(force)} />
      {canForce && <ForceField force={force} setForce={setForce} />}
      <ErrorNotice error={save.error} />
      <Button
        type="submit"
        variant={isCancel ? 'danger' : 'primary'}
        pending={save.isPending}
        disabled={!to}
      >
        {isCancel && target ? `Set to ${target.name}` : 'Update status'}
      </Button>
    </form>
  );
}

export function PayoutDialog({ open, ...props }: DialogProps) {
  return (
    <Dialog
      title={`Update commission for ${props.order.customer.name}`}
      open={open}
      onClose={props.onClose}
    >
      <PayoutForm {...props} />
    </Dialog>
  );
}

function PayoutForm({ order, onClose }: FormProps) {
  const { today } = useSession();
  const { canForce, force, setForce, choices, to, setChosen } = useStatusChoice<CommissionStatus>(
    order.allowedCommissionStatuses,
    COMMISSION_STATUSES,
    order.commissionStatus,
  );
  const [amountError, setAmountError] = useState<string>();
  const save = useAction(api.orders.recordPayout, REFRESH, () => {
    toast.success('Commission updated');
    onClose();
  });
  const hasAmount = to === 'paid' || to === 'clawed_back';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!to) return;
    const form = new FormData(event.currentTarget);
    const typed = hasAmount ? read(form, 'amount') : undefined;
    const cents = typed === undefined ? undefined : parseCents(typed);
    const isUnreadable = cents === null || (cents === 0 && to === 'clawed_back');
    setAmountError(isUnreadable ? 'Write an amount such as 120 or 120.50.' : undefined);
    if (isUnreadable) return;
    save.mutate({
      request: {
        params: { id: order.id },
        body: {
          to,
          force,
          amountCents: cents !== undefined && to === 'clawed_back' ? -cents : cents,
          occurredAt: momentOf(read(form, 'date'), today),
          payPeriod: read(form, 'payPeriod'),
          reference: read(form, 'reference'),
          reason: read(form, 'reason'),
        },
      },
    });
  };
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <SelectField
        label="New commission status"
        options={choices.map((status) => [status, COMMISSION_LABELS[status]] as const)}
        value={to}
        onChange={(event) => setChosen(event.target.value as CommissionStatus)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Date" name="date" type="date" max={today} defaultValue={today} required />
        {hasAmount && (
          <TextField
            label={to === 'paid' ? 'Amount paid (CAD)' : 'Amount taken back (CAD)'}
            name="amount"
            inputMode="decimal"
            error={amountError}
            hint="Leave empty if you do not know it."
          />
        )}
        {hasAmount && <TextField label="Pay period" name="payPeriod" placeholder="2027-01-B" />}
        <TextField label="Reference" name="reference" hint="Statement or dispute number." />
      </div>
      <TextArea label="Reason" name="reason" required={force} hint={reasonHint(force)} />
      {canForce && <ForceField force={force} setForce={setForce} />}
      <ErrorNotice error={save.error} />
      <Button type="submit" variant="primary" pending={save.isPending}>
        Update commission
      </Button>
    </form>
  );
}

export function EditOrderDialog({ open, ...props }: DialogProps) {
  return (
    <Dialog
      title={`Edit order for ${props.order.customer.name}`}
      open={open}
      onClose={props.onClose}
    >
      <EditForm {...props} />
    </Dialog>
  );
}

function EditForm({ order, onClose }: FormProps) {
  const { can } = useSession();
  const canReassign = can('orders.reassign_agent');
  const canAssign = can('orders.assign');
  const { agents, sources } = useReferenceOptions();
  const people = useAssignableOptions(canAssign);
  const save = useAction(api.orders.update, REFRESH, () => {
    toast.success('Order saved');
    onClose();
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const before = {
      saleDate: order.saleDate,
      installDate: order.installDate,
      accountNumber: order.accountNumber,
      orderNumber: order.orderNumber,
      orderType: order.orderType,
      ...(canReassign && { agentId: order.agent.id }),
      sourceId: order.source.id,
      ...(canAssign && { assignedEmployeeId: order.assignedEmployee?.id ?? null }),
    };
    // Only changed fields are sent, because naming an agent also settles the credit question.
    const body = Object.fromEntries(
      Object.entries(before).flatMap(([name, old]) => {
        const value = read(form, name) ?? null;
        return value === old ? [] : [[name, value]];
      }),
    );
    if (Object.keys(body).length === 0) {
      onClose();
      return;
    }
    save.mutate({ request: { params: { id: order.id }, body }, version: order.version });
  };
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
      <TextField
        label="Sale date"
        name="saleDate"
        type="date"
        defaultValue={order.saleDate}
        required
      />
      <TextField
        label="Install date"
        name="installDate"
        type="date"
        defaultValue={order.installDate ?? ''}
      />
      <TextField
        label="Account number"
        name="accountNumber"
        defaultValue={order.accountNumber ?? ''}
      />
      <TextField label="Order number" name="orderNumber" defaultValue={order.orderNumber ?? ''} />
      <SelectField
        label="Order type"
        name="orderType"
        options={ORDER_TYPE_OPTIONS}
        {...(order.orderType === null && { empty: 'Not set' })}
        defaultValue={order.orderType ?? ''}
      />
      {canReassign ? (
        <SelectField
          key={`agent-${agents.length}`}
          label="Agent"
          name="agentId"
          options={agents}
          defaultValue={order.agent.id}
        />
      ) : (
        <TextField label="Agent" value={order.agent.name} readOnly disabled />
      )}
      <SelectField
        key={`source-${sources.length}`}
        label="Source"
        name="sourceId"
        options={sources}
        defaultValue={order.source.id}
      />
      {canAssign && (
        <SelectField
          key={`assignee-${people.length}`}
          label="Assigned to"
          name="assignedEmployeeId"
          empty="No one"
          options={people}
          defaultValue={order.assignedEmployee?.id ?? ''}
        />
      )}
      <div className="grid gap-4 sm:col-span-2">
        <ErrorNotice error={save.error} />
        <Button type="submit" variant="primary" pending={save.isPending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
