'use client';

import { api } from '@crm/contracts';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Empty } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session';
import { useFilters, usePages } from '@/lib/use-filters';
import { AgingChart } from './aging-chart';
import { orderColumns } from './orders-table';

const VIEWS = [
  ['missing', 'Missing', 'No order is missing its commission.'],
  ['disputed', 'Disputed', 'No dispute is open with the provider.'],
  ['expected', 'Expected', 'No commission is on its way.'],
  ['clawed_back', 'Clawed back', 'The provider took nothing back.'],
] as const;
const FILTERS = ['view'] as const;

export function CommissionPage() {
  const { can } = useSession();
  const { values, set } = useFilters(FILTERS);
  const [view, , empty] = VIEWS.find(([name]) => name === values.view) ?? VIEWS[0];
  const pages = usePages(view);
  const query = useApi(api.orders.list, {
    query: {
      commissionStatus: view,
      sort: 'saleDate',
      ...(pages.cursor && { cursor: pages.cursor }),
    },
  });
  return (
    <Page
      title="Commission"
      about="Orders whose money has not settled, oldest sale first. Open an order to record a payment or a dispute."
    >
      {can('reports.view') && (
        <Panel title="Missing or disputed, by days since install" className="max-w-2xl">
          <AgingChart />
        </Panel>
      )}
      <Panel flush>
        <div
          role="group"
          aria-label="Commission status"
          className="flex flex-wrap gap-1 border-b p-3"
        >
          {VIEWS.map(([name, label]) => (
            <button
              key={name}
              type="button"
              aria-pressed={name === view}
              className={cn(
                'rounded-md px-3 py-1.5 hover:bg-ground',
                name === view && 'bg-selected font-semibold text-primary',
              )}
              onClick={() => set({ view: name })}
            >
              {label}
            </button>
          ))}
        </div>
        <DataTable
          label="Orders by commission status"
          query={query}
          columns={orderColumns}
          pages={pages}
          empty={<Empty title={empty} />}
        />
      </Panel>
    </Page>
  );
}
