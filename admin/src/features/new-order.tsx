'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { api, type ResponseOf } from '@crm/contracts';
import {
  defaultInstallDate,
  inferOrderType,
  normalizeName,
  parseAddress,
  PROVINCES,
  WEBSITE_SOURCE_CODE,
  type OrderType,
} from '@crm/domain';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import {
  useFieldArray,
  useForm,
  useWatch,
  type Control,
  type DefaultValues,
  type FieldPath,
  type UseFormRegister,
} from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Loading, Notice } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { ApiProblem, useAction, useApi } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { ORDER_TYPE_OPTIONS, orderTypeLabel } from './order-board-tools';
import { useAssignableOptions, useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';

const schema = api.orders.create.body;
type Values = z.input<typeof schema>;

const PROVINCE_OPTIONS: Option[] = PROVINCES.map((province) => [province, province]);
const blankToUndefined = { setValueAs: (value: string) => value || undefined };

export type OrderValues = Values;
export type OrderBody = z.output<typeof schema>;

export function NewOrderPage() {
  const router = useRouter();
  const { today } = useSession();
  const params = useSearchParams();
  const customerId = params.get('customer');
  const leadId = z.uuid().safeParse(params.get('lead')).data ?? null;
  const create = useAction(
    api.orders.create,
    ['orders', 'customers', 'exceptions', 'leads'],
    (order) => {
      toast.success(leadId ? 'Order created and the lead converted' : 'Order created');
      router.push(`/orders/${order.id}`);
    },
  );
  const { fromLead, error: leadError, retry } = useLeadDefaults(leadId);
  if (leadId && leadError) {
    return (
      <Page title="New order" back={{ href: '/leads', label: 'Leads' }}>
        <ErrorNotice error={leadError} onRetry={retry} />
      </Page>
    );
  }
  if (leadId && !fromLead) return <Loading label="Reading the lead" />;
  return (
    <Page
      title={fromLead ? `New order for ${fromLead.name}` : 'New order'}
      back={
        leadId ? { href: `/leads/${leadId}`, label: 'Lead' } : { href: '/orders', label: 'Orders' }
      }
    >
      <OrderForm
        defaults={{
          status: 'booked',
          saleDate: today,
          lines: [{ productId: '', quantity: 1 }],
          ...(fromLead?.defaults ??
            (customerId ? { customerId } : { customer: { type: 'person' } })),
        }}
        notes={fromLead?.notes}
        startWithAddress={fromLead ? fromLead.hasAddress : undefined}
        submitLabel={leadId ? 'Create order and convert the lead' : 'Create order'}
        action={create}
        onSubmit={(body, onError) =>
          create.mutate({ request: { body: { ...body, ...(leadId && { leadId }) } } }, { onError })
        }
      />
    </Page>
  );
}

/** What the lead page keeps for the order form: the contact details it showed in full. */
export const leadContactKey = (leadId: string) => ['leads', 'convert', leadId] as const;
export type LeadContact = ResponseOf<typeof api.leads.reveal>;

/**
 * Fills the order form from a lead. Contact details come only from the lead page's audited reveal,
 * kept in memory; after a reload they are typed again.
 */
function useLeadDefaults(leadId: string | null) {
  const queryClient = useQueryClient();
  const lead = useApi(
    api.leads.get,
    { params: { id: leadId ?? '' } },
    { enabled: leadId !== null },
  );
  const sources = useApi(api.reference.sources, {}, { enabled: leadId !== null });
  const error = lead.error ?? sources.error;
  const retry = () => {
    if (lead.error) void lead.refetch();
    if (sources.error) void sources.refetch();
  };
  return { fromLead: leadDefaults(leadId, lead.data, sources.data, queryClient), error, retry };
}

function leadDefaults(
  leadId: string | null,
  lead: ResponseOf<typeof api.leads.get> | undefined,
  sourceList: ResponseOf<typeof api.reference.sources> | undefined,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  if (!leadId || !lead || !sourceList) return null;
  const contact = queryClient.getQueryData<LeadContact>(leadContactKey(leadId));
  const name = normalizeName(lead.name);
  const customer = name.ok ? name.value : { type: 'person' as const, lastName: lead.name };
  const address = contact?.address ? parseAddress(contact.address) : null;
  const province = PROVINCES.find((code) => code === address?.province);
  const website = sourceList.items.find((source) => source.code === WEBSITE_SOURCE_CODE);
  const postalCode = address?.postalCode ?? lead.postalCode;
  return {
    name: lead.name,
    hasAddress: Boolean(address?.street ?? postalCode),
    defaults: {
      customer: {
        ...customer,
        ...(contact && { phone: contact.phone, email: contact.email ?? undefined }),
      },
      ...(lead.channel === 'website' && website && { sourceId: website.id }),
      address: {
        street: address?.street ?? undefined,
        city: address?.city ?? undefined,
        province,
        postalCode: postalCode ?? undefined,
      },
    } satisfies DefaultValues<Values>,
    notes: {
      'customer.lastName': 'From the lead. Check the spelling.',
      ...(!contact && {
        'customer.phone': 'Open the lead and choose Convert to order to fill the contact details.',
      }),
    } satisfies FieldNotes,
  };
}

/** Notes shown under fields, such as where a prefilled value came from. */
export type FieldNotes = Partial<Record<FieldPath<Values>, ReactNode>>;

/**
 * The order form, shared by "New order" and the agreement review. `lineSources` labels the
 * starting product lines; `onSubmit` also receives each submitted line's source, so a caller can
 * tell which agreement line a chosen product belongs to.
 */
export function OrderForm({
  defaults,
  submitLabel,
  action,
  onSubmit,
  notes = {},
  lineSources = [],
  startWithAddress,
  className,
}: {
  defaults: DefaultValues<Values>;
  submitLabel: string;
  action: { isPending: boolean; error: Error | null };
  onSubmit: (
    body: OrderBody,
    onError: (failure: Error) => void,
    sources: (string | undefined)[],
  ) => void;
  notes?: FieldNotes;
  lineSources?: readonly string[];
  startWithAddress?: boolean;
  className?: string;
}) {
  const { orderScope, can } = useSession();
  // An agent's login always sells as that agent; the API fills it in.
  const sellsAsOwnAgent = orderScope === 'own';
  const canAssign = can('orders.assign');
  const people = useAssignableOptions(canAssign);
  const customerId = defaults.customerId ?? null;
  // A new order starts with an empty address; a reviewed agreement only when one was read.
  const [hasAddress, setHasAddress] = useState(startWithAddress ?? true);
  const { agents, sources, products } = useReferenceOptions({ activeOnly: true });
  const knownCustomer = useApi(
    api.customers.get,
    { params: { id: customerId ?? '' } },
    { enabled: customerId !== null },
  );
  // Fields that are not shown are not sent: the address is optional as a whole.
  const { control, register, setError, setValue, getFieldState, formState, handleSubmit } = useForm<
    Values,
    unknown,
    z.output<typeof schema>
  >({
    resolver: zodResolver(schema),
    shouldUnregister: true,
    defaultValues: defaults,
  });
  const lines = useFieldArray({ control, name: 'lines' });
  // Field ids of the starting lines never change, so they keep their source through edits.
  const [sourceById] = useState(
    () => new Map(lines.fields.map((field, index) => [field.id, lineSources[index]])),
  );
  const [customerType, accountNumber, relatedOrderId, installDate] = useWatch({
    control,
    name: ['customer.type', 'accountNumber', 'relatedOrderId', 'installDate'],
  });
  const suggestion = useInstallSuggestion(control, knownCustomer.data?.type);
  const error = (name: FieldPath<Values>) => getFieldState(name, formState).error?.message;
  const text = (name: FieldPath<Values>, label: string) => ({
    label,
    error: error(name),
    ...(notes[name] !== undefined && { hint: notes[name] }),
    ...register(name, blankToUndefined),
  });
  const isDuplicate =
    action.error instanceof ApiProblem && action.error.problem.code === 'duplicate_account';

  const submit = handleSubmit((body) => {
    onSubmit(
      body,
      (failure) => {
        if (!(failure instanceof ApiProblem)) return;
        for (const { path, message } of failure.problem.issues ?? []) {
          const field = path.replace(/^order\./, '');
          setError((field === 'phone' ? 'customer.phone' : field) as FieldPath<Values>, {
            message,
          });
        }
      },
      lines.fields.map((field) => sourceById.get(field.id)),
    );
  });

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className={className ?? 'grid max-w-4xl gap-5'}
      noValidate
    >
      <Panel title="Customer">
        {customerId ? (
          <p>
            {knownCustomer.data?.name ?? 'Loading…'}
            <input type="hidden" {...register('customerId')} />
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Type"
              className="sm:col-span-2 sm:max-w-60"
              options={[
                ['person', 'Person'],
                ['business', 'Business'],
              ]}
              {...register('customer.type')}
            />
            {customerType === 'business' ? (
              <TextField
                key="legalName"
                className="sm:col-span-2"
                {...text('customer.legalName', 'Legal name')}
                error={error('customer.legalName') ?? error('customer.lastName')}
              />
            ) : (
              <>
                <TextField key="first" {...text('customer.firstName', 'First name')} />
                <TextField key="last" {...text('customer.lastName', 'Last name')} />
              </>
            )}
            <TextField type="tel" {...text('customer.phone', 'Phone')} />
            <TextField type="email" {...text('customer.email', 'Email')} />
          </div>
        )}
      </Panel>

      <Panel
        title="Service address"
        actions={
          <Button variant="quiet" onClick={() => setHasAddress(!hasAddress)}>
            {hasAddress ? 'Remove address' : 'Add address'}
          </Button>
        }
      >
        {hasAddress ? (
          <div className="grid gap-4 sm:grid-cols-6">
            <TextField className="sm:col-span-4" {...text('address.street', 'Street')} />
            <TextField className="sm:col-span-2" {...text('address.unit', 'Unit')} />
            <TextField className="sm:col-span-2" {...text('address.city', 'City')} />
            <SelectField
              className="sm:col-span-2"
              empty="Choose"
              options={PROVINCE_OPTIONS}
              {...text('address.province', 'Province')}
            />
            <TextField
              className="sm:col-span-2"
              placeholder="A1A 1A1"
              {...text('address.postalCode', 'Postal code')}
            />
          </div>
        ) : (
          <p className="text-muted">No address. You can add it later.</p>
        )}
      </Panel>

      <Panel title="Sale">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Save as"
            options={[
              ['booked', 'Booked order'],
              ['draft', 'Draft, contact details can follow'],
            ]}
            {...register('status')}
          />
          <SelectField
            empty="Work it out from the customer and products"
            options={ORDER_TYPE_OPTIONS}
            {...text('orderType', 'Order type')}
          />
          <div className="grid grid-cols-2 gap-4">
            <TextField type="date" {...text('saleDate', 'Sale date')} />
            <TextField
              type="date"
              {...text('installDate', 'Install date')}
              hint={
                suggestion &&
                (suggestion.date === installDate ? (
                  `Usual for ${orderTypeLabel(suggestion.type).toLowerCase()} orders.`
                ) : (
                  <button
                    type="button"
                    className="text-left text-primary underline-offset-2 hover:underline"
                    onClick={() =>
                      setValue('installDate', suggestion.date, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                  >
                    Use {formatDate(suggestion.date)}, usual for{' '}
                    {orderTypeLabel(suggestion.type).toLowerCase()} orders
                  </button>
                ))
              }
            />
          </div>
          <TextField placeholder="099-1234-5678" {...text('accountNumber', 'Account number')} />
          <TextField
            inputMode="numeric"
            hint="13 digits, keeping the zeros at the start. A K number only once Business rules allow it."
            {...text('orderNumber', 'Order number')}
          />
          {sellsAsOwnAgent ? (
            <TextField label="Agent" value={agents[0]?.[1] ?? 'You'} readOnly disabled />
          ) : (
            <SelectField
              key={`agents-${agents.length}`}
              empty="Choose"
              options={agents}
              {...text('agentId', 'Agent')}
            />
          )}
          {canAssign && (
            <SelectField
              key={`assignees-${people.length}`}
              empty="No one"
              options={people}
              {...text('assignedEmployeeId', 'Assigned to')}
            />
          )}
          <SelectField
            key={`sources-${sources.length}`}
            empty="Choose"
            options={sources}
            {...text('sourceId', 'Source')}
          />
          <TextField
            hint="If it belongs to another agent, an admin decides who gets the credit."
            {...text('portalLogin', 'Portal login used')}
          />
        </div>
      </Panel>

      <Panel
        title="Products"
        actions={
          <Button variant="quiet" onClick={() => lines.append({ productId: '', quantity: 1 })}>
            <Plus aria-hidden />
            Add product
          </Button>
        }
      >
        <div className="grid gap-3">
          {lines.fields.map((line, index) => (
            <div key={line.id} className="flex items-start gap-3">
              <SelectField
                className="min-w-0 flex-1"
                label={index === 0 ? 'Main product' : 'Add-on'}
                empty="Choose"
                options={products}
                error={error(`lines.${index}.productId`)}
                hint={sourceById.get(line.id) && `On the agreement: ${sourceById.get(line.id)}`}
                {...register(`lines.${index}.productId`, blankToUndefined)}
              />
              <TextField
                className="w-24"
                label="Quantity"
                type="number"
                min={1}
                error={error(`lines.${index}.quantity`)}
                {...register(`lines.${index}.quantity`, { valueAsNumber: true })}
              />
              <PlanField
                control={control}
                index={index}
                register={register}
                error={error(`lines.${index}.detail`)}
              />
              <Button
                variant="quiet"
                className="mt-6.5"
                aria-label="Remove product"
                disabled={lines.fields.length === 1}
                onClick={() => lines.remove(index)}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
          <TextArea hint="Never write down a customer’s password." {...text('note', 'Note')} />
        </div>
      </Panel>

      {(isDuplicate || relatedOrderId) && accountNumber && (
        <LinkOrder
          accountNumber={accountNumber}
          isChosen={Boolean(relatedOrderId)}
          linkError={error('linkType')}
          canOverride={can('orders.override')}
          register={register}
        />
      )}
      {!isDuplicate && <ErrorNotice error={action.error} />}
      <Button
        type="submit"
        variant="primary"
        pending={action.isPending}
        className="justify-self-start"
      >
        {submitLabel}
      </Button>
    </form>
  );
}

/** Shown when the account is already in use: the rules may allow this only for linked orders. */
function LinkOrder({
  accountNumber,
  isChosen,
  linkError,
  canOverride,
  register,
}: {
  accountNumber: string;
  isChosen: boolean;
  linkError: string | undefined;
  canOverride: boolean;
  register: UseFormRegister<Values>;
}) {
  const { data } = useApi(api.orders.list, { query: { search: accountNumber.trim() } });
  const options: Option[] = (data?.items ?? []).map((order) => [
    order.id,
    `${order.customer.name}, sold ${formatDate(order.saleDate)}`,
  ]);
  return (
    <Panel title="This account already has an order">
      <div className="grid gap-4">
        <Notice>
          If this is a renewal or an add-on, link it to the earlier order. Otherwise check the
          account number.
        </Notice>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Earlier order"
            empty="Choose"
            options={options}
            {...register('relatedOrderId', blankToUndefined)}
          />
          {isChosen && (
            <SelectField
              label="This order is"
              empty="Choose"
              error={linkError}
              options={[
                ['renewal', 'A renewal'],
                ['add_on', 'An add-on'],
              ]}
              {...register('linkType', blankToUndefined)}
            />
          )}
        </div>
        {canOverride && !isChosen && (
          <TextArea
            label="Or save it as a separate order, because"
            hint="The reason is kept in the audit log, and the order is listed under Problems for a second look."
            maxLength={1000}
            {...register('duplicateReason', blankToUndefined)}
          />
        )}
      </div>
    </Panel>
  );
}

/** The plan name of a mobile line (spec §5.2); other products have no plan to name. */
function PlanField({
  control,
  index,
  register,
  error,
}: {
  control: Control<Values>;
  index: number;
  register: UseFormRegister<Values>;
  error: string | undefined;
}) {
  const productId = useWatch({ control, name: `lines.${index}.productId` });
  const products = useApi(api.reference.products, {}, { staleTime: 5 * 60_000 });
  const category = products.data?.items.find((item) => item.id === productId)?.category;
  if (category !== 'mobile') return null;
  return (
    <TextField
      className="w-48"
      label="Plan"
      error={error}
      {...register(`lines.${index}.detail`, blankToUndefined)}
    />
  );
}

/**
 * The install date the business rules suggest: the sale date plus the days set for the order type.
 * Without a chosen type it uses the same guess as the server. Null until the rules have loaded.
 */
function useInstallSuggestion(
  control: Control<Values>,
  knownCustomerType: 'person' | 'business' | undefined,
): { date: string; type: OrderType } | null {
  const [saleDate, chosenType, customerType, lines] = useWatch({
    control,
    name: ['saleDate', 'orderType', 'customer.type', 'lines'],
  });
  const policies = useApi(api.policies.list, {}, { staleTime: 5 * 60_000 });
  const products = useApi(api.reference.products, {}, { staleTime: 5 * 60_000 });
  const categories = useMemo(() => {
    const byId = new Map((products.data?.items ?? []).map((item) => [item.id, item.category]));
    return (lines ?? []).flatMap((line) => {
      const category = line?.productId ? byId.get(line.productId) : undefined;
      return category ? [category] : [];
    });
  }, [lines, products.data]);
  const policy = policies.data?.items.find(
    (version) => version.version === policies.data?.currentVersion,
  );
  if (!policy || !saleDate || !/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) return null;
  const type: OrderType =
    chosenType ??
    inferOrderType({
      customerType: knownCustomerType ?? customerType ?? 'person',
      productCategories: categories,
    });
  return { date: defaultInstallDate(saleDate, type, policy.config), type };
}
