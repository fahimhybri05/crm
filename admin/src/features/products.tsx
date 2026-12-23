'use client';

import { api, type ClientRequestOf, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Empty, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { useSession } from '@/lib/session';
import { RecordDialog } from './record-dialog';

type Product = ResponseOf<typeof api.reference.products>['items'][number];
type NewProduct = NonNullable<ClientRequestOf<typeof api.reference.createProduct>['body']>;

const CATEGORIES: readonly (readonly [NewProduct['category'], string])[] = [
  ['internet', 'Internet'],
  ['tv', 'TV'],
  ['security', 'Security'],
  ['phone', 'Phone'],
  ['5g', '5G'],
  ['business', 'Business'],
  ['mobile', 'Mobile'],
];
const categoryLabel = (value: string) =>
  CATEGORIES.find(([category]) => category === value)?.[1] ?? value;

export function ProductsPage() {
  const { can } = useSession();
  const canManage = can('reference.manage');
  const query = useApi(api.reference.products);

  const columns = useMemo<ColumnDef<Product>[]>(
    () => [
      {
        id: 'name',
        header: 'Product',
        accessorFn: (product) => `${product.name} ${product.code}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original: product } }) => (
          <div>
            <span className="font-semibold">{product.name}</span>
            <div className="text-muted">{product.code}</div>
          </div>
        ),
      },
      {
        id: 'category',
        header: 'Category',
        accessorFn: (product) => categoryLabel(product.category),
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: CATEGORIES.map(([, label]) => [label, label] as const),
        },
        cell: ({ row }) => categoryLabel(row.original.category),
      },
      {
        id: 'speed',
        header: 'Speed',
        accessorFn: (product) => product.speedMbps ?? -1,
        meta: { numeric: true, filterVariant: 'number' },
        cell: ({ row }) =>
          row.original.speedMbps ? `${formatNumber(row.original.speedMbps)} Mbps` : '—',
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (product) => (product.active ? 'Active' : 'Inactive'),
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: [
            ['Active', 'Active'],
            ['Inactive', 'Inactive'],
          ],
        },
        cell: ({ row }) =>
          row.original.active ? <Tag tone="good">Active</Tag> : <Tag>Inactive</Tag>,
      },
      {
        id: 'aliases',
        header: 'Spellings in files',
        accessorFn: (product) => product.aliases.join(', '),
        meta: { filterVariant: 'text' },
        cell: ({ row }) => row.original.aliases.join(', ') || '—',
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original: product } }) => (
                <div className="flex justify-end">
                  <RecordDialog
                    endpoint={api.reference.addProductAlias}
                    button="Add spelling"
                    title={`Add a spelling for ${product.name}`}
                    done="Spelling added"
                    save="Add spelling"
                    toRequest={(read) => ({
                      params: { id: product.id },
                      body: { alias: read('alias') ?? '' },
                    })}
                  >
                    <TextField
                      label="Spelling"
                      name="alias"
                      hint="As it appears in the Products column of a file."
                      required
                    />
                  </RecordDialog>
                  <RecordDialog
                    endpoint={api.reference.updateProduct}
                    button="Edit"
                    title={`Edit ${product.name}`}
                    done="Product saved"
                    save="Save changes"
                    version={product.version}
                    toRequest={(read, form) => ({
                      params: { id: product.id },
                      body: { name: read('name'), active: form.has('active') },
                    })}
                  >
                    <TextField label="Name" name="name" defaultValue={product.name} required />
                    <CheckField
                      label="Can be chosen for new orders"
                      name="active"
                      defaultChecked={product.active}
                    />
                  </RecordDialog>
                </div>
              ),
            } satisfies ColumnDef<Product>,
          ]
        : []),
    ],
    [canManage],
  );

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Products"
          titleAs="h1"
          subtitle="Imports recognise a product by its spellings."
          label="Products"
          gridId="products"
          fillHeight
          query={query}
          columns={columns}
          toolbarExtra={
            canManage && (
              <RecordDialog
                endpoint={api.reference.createProduct}
                variant="primary"
                className="h-8 px-2.5 text-xs"
                button="Add product"
                title="Add a product"
                done="Product added"
                save="Add product"
                toRequest={(read) => {
                  const speed = read('speedMbps');
                  return {
                    body: {
                      name: read('name') ?? '',
                      code: read('code') ?? '',
                      category: read('category') as NewProduct['category'],
                      speedMbps: speed ? Number(speed) : null,
                    },
                  };
                }}
              >
                <TextField label="Name" name="name" required />
                <TextField
                  label="Code"
                  name="code"
                  hint="Letters, digits and underscores. It cannot change later."
                  required
                />
                <SelectField label="Category" name="category" options={CATEGORIES} />
                <TextField label="Speed (Mbps)" name="speedMbps" type="number" min={1} />
              </RecordDialog>
            )
          }
          empty={<Empty title="No products yet" />}
        />
      </Panel>
    </ViewportPage>
  );
}
