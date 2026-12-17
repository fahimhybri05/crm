'use client';

import { api, type ClientRequestOf, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Empty, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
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
];
const categoryLabel = (value: string) =>
  CATEGORIES.find(([category]) => category === value)?.[1] ?? value;

const columns: ColumnDef<Product>[] = [
  {
    id: 'name',
    header: 'Product',
    cell: ({ row: { original: product } }) => (
      <div>
        <span className="font-semibold">{product.name}</span>{' '}
        {!product.active && <Tag>Inactive</Tag>}
        <div className="text-muted">{product.code}</div>
      </div>
    ),
  },
  { id: 'category', header: 'Category', cell: ({ row }) => categoryLabel(row.original.category) },
  {
    id: 'aliases',
    header: 'Spellings in files',
    cell: ({ row }) => row.original.aliases.join(', ') || '—',
  },
  {
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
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
  },
];

export function ProductsPage() {
  const query = useApi(api.reference.products);
  return (
    <Page
      title="Products"
      about="Imports recognise a product by its spellings."
      actions={
        <RecordDialog
          endpoint={api.reference.createProduct}
          variant="primary"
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
      }
    >
      <Panel flush>
        <DataTable
          label="Products"
          query={query}
          columns={columns}
          empty={<Empty title="No products yet" />}
        />
      </Panel>
    </Page>
  );
}
