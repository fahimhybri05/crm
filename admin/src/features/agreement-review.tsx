'use client';

import { api } from '@crm/contracts';
import { normalizeName, PROVINCES } from '@crm/domain';
import { RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { DefaultValues } from 'react-hook-form';
import { toast } from 'sonner';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Notice, Tag } from '@/components/ui/feedback';
import { TextArea } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { useSession } from '@/lib/session';
import { AGREEMENT_STATUS, type AgreementItem } from './agreements';
import { OrderForm, type FieldNotes, type OrderValues } from './new-order';
import { RecordDialog } from './record-dialog';

const OPEN: readonly AgreementItem['status'][] = ['extracted', 'needs_review', 'duplicate'];

const CHECK = (
  <span className="text-warning">Read with low confidence. Check it against the PDF.</span>
);
const FROM_NAME = <span className="text-warning">Taken from the file name. Check it.</span>;

/** Prefills the order form from what was read; uncertain values get a note. */
function prefill(
  item: AgreementItem,
  today: string,
): { defaults: DefaultValues<OrderValues>; notes: FieldNotes } {
  const fields = item.fields;
  const notes: FieldNotes = {};
  const note = (
    paths: (keyof FieldNotes)[],
    field: { confidence: string; source: string } | null | undefined,
  ) => {
    if (!field) return;
    const text =
      field.source === 'filename' ? FROM_NAME : field.confidence === 'low' ? CHECK : null;
    if (text) for (const path of paths) notes[path] = text;
  };

  const nameField =
    fields?.customerName ??
    (item.hint.name
      ? { value: item.hint.name, confidence: 'low', source: 'filename' as const }
      : null);
  const name = nameField ? normalizeName(nameField.value) : null;
  const customer: NonNullable<DefaultValues<OrderValues>['customer']> =
    name?.ok && name.value.type === 'business'
      ? { type: 'business', legalName: name.value.legalName }
      : {
          type: 'person',
          ...(name?.ok && name.value.type === 'person'
            ? { firstName: name.value.firstName ?? undefined, lastName: name.value.lastName }
            : {}),
        };
  note(['customer.firstName', 'customer.lastName', 'customer.legalName'], nameField);

  const phoneField =
    fields?.phone ??
    (item.hint.phone
      ? { value: item.hint.phone, confidence: 'low', source: 'filename' as const }
      : null);
  if (phoneField) customer.phone = phoneField.value;
  note(['customer.phone'], phoneField);
  if (fields?.email) customer.email = fields.email.value;
  note(['customer.email'], fields?.email);

  const address = fields?.serviceAddress?.value;
  note(['address.street', 'address.city', 'address.postalCode'], fields?.serviceAddress);
  note(['accountNumber'], fields?.accountNumber);
  note(['orderNumber'], fields?.orderNumber);
  note(['saleDate'], fields?.saleDate);
  note(['orderType'], fields?.orderType);
  note(['portalLogin'], fields?.portalLogin);

  const lines = item.suggestions.map((line) => ({ productId: line.productId ?? '', quantity: 1 }));
  return {
    defaults: {
      status: 'booked',
      customer,
      ...(address && {
        address: {
          street: address.street ?? undefined,
          city: address.city ?? undefined,
          province: PROVINCES.find((code) => code === address.province),
          postalCode: address.postalCode ?? undefined,
        },
      }),
      accountNumber: fields?.accountNumber?.value,
      orderNumber: fields?.orderNumber?.value,
      orderType: fields?.orderType?.value,
      portalLogin: fields?.portalLogin?.value,
      saleDate: item.batch.saleDate ?? fields?.saleDate?.value ?? today,
      agentId: item.batch.agentId ?? undefined,
      sourceId: item.batch.sourceId ?? undefined,
      lines: lines.length > 0 ? lines : [{ productId: '', quantity: 1 }],
    },
    notes,
  };
}

export function AgreementReviewPage({ id }: { id: string }) {
  const router = useRouter();
  const { today, can } = useSession();
  const query = useApi(
    api.agreements.get,
    { params: { id } },
    { refetchInterval: (latest) => (latest.state.data?.status === 'processing' ? 2000 : false) },
  );
  const item = query.data;
  const [remember, setRemember] = useState(true);
  const confirm = useAction(
    api.agreements.confirm,
    ['agreements', 'orders', 'customers', 'exceptions', 'reference'],
    (result) => {
      toast.success('Order created from the agreement');
      router.push(`/orders/${result.orderId ?? ''}`);
    },
  );
  const retry = useAction(api.agreements.retry, ['agreements'], () => {
    toast.success('Reading the file again');
  });
  const form = useMemo(() => (item ? prefill(item, today) : null), [item, today]);

  if (query.error && !item)
    return <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />;
  if (!item || !form) return <p className="p-7 text-muted">Loading…</p>;

  const [label, tone] = AGREEMENT_STATUS[item.status];
  const isOpen = OPEN.includes(item.status);
  const unmapped = item.suggestions.filter((line) => !line.productId);
  const canRemember = can('reference.manage') && unmapped.length > 0;
  const keyOf = new Map(item.suggestions.map((line) => [line.text, line.key]));

  return (
    <Page
      title={item.fileName}
      about={
        <span className="flex flex-wrap items-center gap-2">
          <Tag tone={tone}>{label}</Tag>
          <span className="text-muted">
            Uploaded by {item.uploadedBy.name}
            {item.method === 'text' &&
              item.fields?.template !== 'unknown' &&
              ', read from the text layer'}
            {item.method === 'ocr' && ', read from the scan by text recognition'}
          </span>
        </span>
      }
      back={{ href: '/agreements', label: 'Agreements' }}
      actions={
        (item.status !== 'confirmed' || item.orderDeleted) && (
          <div className="flex gap-2">
            <Button
              variant="quiet"
              pending={retry.isPending}
              disabled={item.status === 'processing'}
              onClick={() => retry.mutate({ request: { params: { id } }, version: item.version })}
            >
              <RotateCw aria-hidden />
              Read again
            </Button>
            {item.status !== 'skipped' && item.status !== 'confirmed' && (
              <RecordDialog
                endpoint={api.agreements.skip}
                button="Skip"
                title={`Skip ${item.fileName}`}
                done="Agreement skipped"
                save="Skip agreement"
                version={item.version}
                toRequest={(read) => ({ params: { id }, body: { reason: read('reason') ?? '' } })}
              >
                <TextArea name="reason" label="Why is no order needed?" required maxLength={500} />
              </RecordDialog>
            )}
          </div>
        )
      }
    >
      <ErrorNotice error={retry.error} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label="Agreement PDF" className="lg:sticky lg:top-4">
          <iframe
            title={`PDF of ${item.fileName}`}
            src={`/api/v1/files/${item.fileId}`}
            className="h-[60vh] w-full rounded-2xl border bg-surface lg:h-[calc(100dvh-9rem)]"
          />
        </section>

        <div className="grid gap-5">
          <StateNotices item={item} />
          {item.fields && item.fields.services.length > 0 && (
            <Panel title="Read from the agreement">
              <ul className="grid gap-1 text-sm">
                {item.fields.services.map((line, index) => (
                  <li key={`${line.text}-${index}`} className="flex justify-between gap-3">
                    <span className={line.kind === 'service' ? 'font-medium' : 'text-muted'}>
                      {line.text}
                    </span>
                    <span className="tabular-nums text-muted">{formatMoney(line.amountCents)}</span>
                  </li>
                ))}
              </ul>
              {item.fields.monthlyCents && (
                <p className="mt-3 text-sm text-muted">
                  Monthly charges: {formatMoney(item.fields.monthlyCents.value)}
                </p>
              )}
              {canRemember && isOpen && (
                <label className="mt-3 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(event) => setRemember(event.target.checked)}
                  />
                  Remember the products I choose for{' '}
                  {unmapped.length === 1 ? 'this line' : 'these lines'} next time
                </label>
              )}
            </Panel>
          )}
          {isOpen && (
            <OrderForm
              key={`${item.id}-${item.version}`}
              className="grid gap-5"
              defaults={form.defaults}
              notes={form.notes}
              lineSources={item.suggestions.map((line) => line.text)}
              startWithAddress={form.defaults.address !== undefined}
              submitLabel="Create order"
              action={confirm}
              onSubmit={(order, onError, sources) => {
                const chosen = order.lines.flatMap((line, index) => {
                  const text = sources[index];
                  const key = text ? keyOf.get(text) : undefined;
                  return key && unmapped.some((open) => open.key === key)
                    ? [{ key, productId: line.productId }]
                    : [];
                });
                confirm.mutate(
                  {
                    request: {
                      params: { id },
                      body: { order, rememberProducts: remember && canRemember ? chosen : [] },
                    },
                    version: item.version,
                  },
                  { onError },
                );
              }}
            />
          )}
        </div>
      </div>
    </Page>
  );
}

function StateNotices({ item }: { item: AgreementItem }) {
  return (
    <>
      {item.status === 'processing' && (
        <Notice tone="neutral">Reading the file. This page updates by itself.</Notice>
      )}
      {item.status === 'failed' && (
        <Notice tone="critical">
          The file could not be read: {item.error ?? 'unknown reason'}. Try “Read again”, or skip
          it.
        </Notice>
      )}
      {item.status === 'confirmed' && item.orderDeleted && (
        <Notice tone="neutral">
          The order created from this agreement was deleted. “Read again” puts it back in the queue
          to create a new one.
        </Notice>
      )}
      {item.status === 'confirmed' && item.orderId && !item.orderDeleted && (
        <Notice tone="good">
          An order was created from this agreement.{' '}
          <Link className="font-semibold underline" href={`/orders/${item.orderId}`}>
            Open the order
          </Link>
        </Notice>
      )}
      {item.status === 'skipped' && (
        <Notice tone="neutral">
          This agreement was skipped. “Read again” puts it back in the queue.
        </Notice>
      )}
      {item.duplicateOrderId && item.status !== 'confirmed' && (
        <Notice tone="critical">
          An order already uses this account or order number.{' '}
          <Link className="font-semibold underline" href={`/orders/${item.duplicateOrderId}`}>
            Open that order
          </Link>{' '}
          before creating another one.
        </Notice>
      )}
      {item.sameFileAs && (
        <Notice>
          The same file was uploaded before.{' '}
          <Link className="font-semibold underline" href={`/agreements/${item.sameFileAs}`}>
            Open the earlier upload
          </Link>
        </Notice>
      )}
      {item.fields?.warnings.map((warning) => (
        <Notice key={warning}>{warning}</Notice>
      ))}
      {item.fields?.saleDate &&
        item.batch.saleDate &&
        item.batch.saleDate !== item.fields.saleDate.value && (
          <Notice tone="neutral">
            The agreement is dated {formatDate(item.fields.saleDate.value)}; the upload set the sale
            date to {formatDate(item.batch.saleDate)}.
          </Notice>
        )}
    </>
  );
}
