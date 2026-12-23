'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Loading, Notice, Tag } from '@/components/ui/feedback';
import { useAction, useApi } from '@/lib/api';
import { formatTime } from '@/lib/format';

type Agreement = ResponseOf<typeof api.orderAgreements.list>['items'][number];
type Reading = Agreement['readings'][number];

const FIELD_LABELS: Readonly<Record<Reading['differences'][number]['field'], string>> = {
  customerName: 'Customer name',
  accountNumber: 'Account number',
  orderNumber: 'Order number',
  phone: 'Phone',
  email: 'Email',
  address: 'Service address',
  saleDate: 'Sale date',
};

const METHOD_LABELS: Readonly<Record<Reading['method'], string>> = {
  text: 'text layer',
  ocr: 'text recognition',
};

/**
 * What was read from the order's agreements, compared with the order (spec §6.3 rules 4 and 7).
 * The text holds personal data and every load is audited, so it loads only when asked.
 */
export function OrderAgreements({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Panel
      title="What the agreement says"
      description="The text read from each signed agreement, and every field where it differs from this order. The order never changes from a reading."
      actions={!open && <Button onClick={() => setOpen(true)}>Show what was read</Button>}
    >
      {open && <AgreementList orderId={orderId} />}
    </Panel>
  );
}

function AgreementList({ orderId }: { orderId: string }) {
  const { data, error, isPending, refetch, isFetching } = useApi(api.orderAgreements.list, {
    params: { id: orderId },
  });
  if (isPending) return <Loading />;
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (data.items.length === 0) {
    return <p className="text-muted">No confirmed agreement is attached to this order.</p>;
  }
  return (
    <div className="grid gap-6">
      {data.items.map((item) => (
        <AgreementReadings
          key={item.itemId}
          orderId={orderId}
          item={item}
          checking={isFetching}
          onCheck={() => void refetch()}
        />
      ))}
    </div>
  );
}

function AgreementReadings({
  orderId,
  item,
  checking,
  onCheck,
}: {
  orderId: string;
  item: Agreement;
  checking: boolean;
  onCheck: () => void;
}) {
  const reread = useAction(api.orderAgreements.reread, [api.orderAgreements.list.tag], () => {
    toast.success('The agreement will be read again in a moment');
  });
  const [latest, ...older] = item.readings;
  return (
    <section className="grid gap-3" aria-label={`Agreement ${item.fileName || 'file'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-medium">
          {item.fileRemoved ? 'Removed file' : item.fileName}{' '}
          <span className="font-normal text-muted">uploaded {formatTime(item.uploadedAt)}</span>
        </p>
        {item.rereadRequestedAt ? (
          <Button onClick={onCheck} pending={checking}>
            <RefreshCw aria-hidden />
            Check for the new reading
          </Button>
        ) : (
          !item.fileRemoved && (
            <Button
              onClick={() =>
                reread.mutate({ request: { params: { id: orderId, itemId: item.itemId } } })
              }
              pending={reread.isPending}
            >
              Read again
            </Button>
          )
        )}
      </div>
      <ErrorNotice error={reread.error} />
      {item.rereadRequestedAt && (
        <Notice>Waiting to be read again since {formatTime(item.rereadRequestedAt)}.</Notice>
      )}
      {item.rereadError && (
        <Notice tone="critical">The last reading asked for failed: {item.rereadError}</Notice>
      )}
      {item.fileRemoved && (
        <Notice>The PDF was removed under the retention rules, so it cannot be read again.</Notice>
      )}
      {latest ? (
        <ReadingView reading={latest} />
      ) : (
        <p className="text-muted">This agreement has no reading.</p>
      )}
      {older.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-primary">
            Earlier readings ({older.length})
          </summary>
          <div className="mt-3 grid gap-4 border-l-2 border-line pl-4">
            {older.map((reading) => (
              <ReadingView key={reading.id} reading={reading} />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

function ReadingView({ reading }: { reading: Reading }) {
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted">
        Read {formatTime(reading.readAt)} by {METHOD_LABELS[reading.method]}, parser version{' '}
        {reading.parserVersion}
      </p>
      {reading.purged ? (
        <p className="text-muted">Removed under the retention rules.</p>
      ) : (
        <>
          {reading.differences.length === 0 ? (
            <p>
              <Tag tone="good">Matches the order</Tag>
            </p>
          ) : (
            <table className="w-full text-left text-sm">
              <caption className="mb-1 text-left font-medium">
                Differs from the order in {reading.differences.length}{' '}
                {reading.differences.length === 1 ? 'field' : 'fields'}
              </caption>
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="py-1 pr-4 font-medium">
                    Field
                  </th>
                  <th scope="col" className="py-1 pr-4 font-medium">
                    On the agreement
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    On the order
                  </th>
                </tr>
              </thead>
              <tbody>
                {reading.differences.map((difference) => (
                  <tr key={difference.field} className="border-t">
                    <th scope="row" className="py-1.5 pr-4 font-medium">
                      {FIELD_LABELS[difference.field]}
                    </th>
                    <td className="py-1.5 pr-4">{difference.read}</td>
                    <td className="py-1.5">
                      {difference.saved ?? <span className="text-muted">Empty</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <details>
            <summary className="cursor-pointer text-sm text-primary">Raw text</summary>
            <pre className="mt-2 max-h-96 overflow-auto rounded-md border bg-ground p-3 text-xs whitespace-pre-wrap">
              {reading.text || 'No text was read.'}
            </pre>
          </details>
        </>
      )}
    </div>
  );
}
