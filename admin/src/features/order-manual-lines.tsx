'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorNotice, Tag } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import {
  formLevelError,
  MONEY_HINT,
  moneyField,
  showServerIssues,
  useDialogForm,
} from '@/lib/forms';

type Lines = ResponseOf<typeof api.commission.manualLines>;
type Line = Lines['items'][number];

/** Blank clears the amount; anything else must read as dollars. */
const optionalMoney = z
  .string()
  .trim()
  .transform((value, context) => {
    if (value === '') return null;
    const cents = moneyField.safeParse(value);
    if (!cents.success) {
      context.addIssue({ code: 'custom', message: MONEY_HINT });
      return z.NEVER;
    }
    return cents.data;
  });

const amountsForm = z
  .object({ agent: optionalMoney, dealer: optionalMoney })
  .transform(({ agent, dealer }) => ({ agentAmountCents: agent, dealerAmountCents: dealer }));

const FIELDS = { agentAmountCents: 'agent', dealerAmountCents: 'dealer' } as const;

const dollars = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2));

/**
 * Commission typed per order line, for products without a fixed value such as mobile plans
 * (spec §17 G10). Shown only to users who set rates; nothing shows when the order has no such line.
 */
export function OrderManualLines({ orderId }: { orderId: string }) {
  const { data, error, isPending, refetch } = useApi(api.commission.manualLines, {
    params: { id: orderId },
  });
  const [editing, setEditing] = useState<Line>();
  // Most orders have no such line, so nothing shows until the answer says otherwise.
  if (isPending) return null;
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (data.items.length === 0) return null;
  return (
    <Panel
      title="Commission typed per line"
      description="These products have no fixed rate. The worker pays the amounts below once the order is installed. A line without an amount earns $0 and counts as rate not set."
    >
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr>
            <th scope="col" className="py-1 pr-4 font-medium">
              Product
            </th>
            <th scope="col" className="py-1 pr-4 font-medium">
              Agent
            </th>
            <th scope="col" className="py-1 pr-4 font-medium">
              Dealer
            </th>
            <th scope="col" className="py-1">
              <span className="sr-only">Change</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((line) => (
            <tr key={line.lineId} className="border-t">
              <th scope="row" className="py-2 pr-4 font-medium">
                {line.product.name}
                {line.quantity > 1 && ` × ${line.quantity}`}
                {line.detail && <span className="block font-normal text-muted">{line.detail}</span>}
              </th>
              <td className="py-2 pr-4 tabular-nums">
                {line.agentAmountCents === null ? (
                  <Tag tone="warning">Not set</Tag>
                ) : (
                  formatMoney(line.agentAmountCents)
                )}
              </td>
              <td className="py-2 pr-4 tabular-nums">
                {line.dealerAmountCents === null ? (
                  <Tag tone="warning">Not set</Tag>
                ) : (
                  formatMoney(line.dealerAmountCents)
                )}
              </td>
              <td className="py-2 text-right">
                <Button variant="quiet" onClick={() => setEditing(line)}>
                  Change amounts
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <AmountsDialog
          orderId={orderId}
          orderVersion={data.orderVersion}
          line={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Panel>
  );
}

function AmountsDialog({
  orderId,
  orderVersion,
  line,
  onClose,
}: {
  orderId: string;
  orderVersion: number;
  line: Line;
  onClose: () => void;
}) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useDialogForm(amountsForm, {
    agent: dollars(line.agentAmountCents),
    dealer: dollars(line.dealerAmountCents),
  });
  const save = useAction(
    api.commission.setManualLine,
    [api.commission.manualLines.tag, 'orders'],
    () => {
      onClose();
      toast.success('Amounts saved. The commission lines update in a moment.');
    },
  );
  const submit = handleSubmit((body) =>
    save.mutate(
      { request: { params: { id: orderId, lineId: line.lineId }, body }, version: orderVersion },
      { onError: (error) => showServerIssues(error, setError, FIELDS) },
    ),
  );
  return (
    <Dialog
      title={`Commission for ${line.product.name}${line.detail ? `, ${line.detail}` : ''}`}
      description="Business rules say whether an amount is for the whole line or per unit, and whether the month's multiplier applies to the agent's amount. Leave an amount empty to clear it."
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          label="Agent pays"
          inputMode="decimal"
          hint={MONEY_HINT}
          error={errors.agent?.message}
          {...register('agent')}
        />
        <TextField
          label="Dealer earns"
          inputMode="decimal"
          hint={MONEY_HINT}
          error={errors.dealer?.message}
          {...register('dealer')}
        />
        <ErrorNotice error={formLevelError(save.error, FIELDS)} />
        <Button type="submit" variant="primary" pending={save.isPending}>
          Save amounts
        </Button>
      </form>
    </Dialog>
  );
}
