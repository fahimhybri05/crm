'use client';

import {
  api,
  PLAN_CATEGORIES,
  type ClientRequestOf,
  type ResponseOf,
  type SiteSettings,
} from '@crm/contracts';
import { PROVINCES } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { Page, Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatDate, formatMoney, formatTime, parseCents } from '@/lib/format';
import { useSession } from '@/lib/session';
import { RecordDialog } from './record-dialog';

type Plan = ResponseOf<typeof api.pricingPlans.list>['items'][number];
type PlanBody = NonNullable<ClientRequestOf<typeof api.pricingPlans.create>['body']>;
type LeadStatus = ResponseOf<typeof api.leadStatuses.list>['items'][number];

const CATEGORY_LABELS: Readonly<Record<(typeof PLAN_CATEGORIES)[number], string>> = {
  internet: 'Internet',
  tv: 'TV',
  bundle: 'Bundles',
  business_internet: 'Business Internet',
  home_internet_5g: '5G Home Internet',
  mobile: 'Mobile',
  home_phone: 'Home Phone',
};
const CATEGORY_OPTIONS: Option[] = PLAN_CATEGORIES.map((code) => [code, CATEGORY_LABELS[code]]);

/** A price the user typed, in cents. A value that is not a price is sent as -1 and refused. */
const cents = (value: string | undefined): number => (value ? (parseCents(value) ?? -1) : -1);
const centsOrNull = (value: string | undefined): number | null => (value ? cents(value) : null);
const dollars = (value: number | null): string => (value === null ? '' : (value / 100).toFixed(2));

function PlanFields({ plan }: { plan?: Plan }) {
  const products = useApi(api.reference.products, {}, { staleTime: 5 * 60_000 });
  const productOptions = useMemo<Option[]>(
    () =>
      (products.data?.items ?? [])
        .filter((product) => product.active || product.id === plan?.productId)
        .map((product) => [product.id, product.name]),
    [products.data, plan?.productId],
  );
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Category"
          name="category"
          options={CATEGORY_OPTIONS}
          defaultValue={plan?.category ?? 'internet'}
        />
        <TextField label="Name" name="name" defaultValue={plan?.name} required />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Speed or label"
          name="label"
          defaultValue={plan?.label ?? ''}
          hint="Such as 1.5 Gbps"
        />
        <TextField
          label="Badge"
          name="badge"
          defaultValue={plan?.badge ?? ''}
          hint="Such as Most popular"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          label="Monthly price ($)"
          name="monthly"
          inputMode="decimal"
          defaultValue={dollars(plan?.monthlyPriceCents ?? null)}
          required
        />
        <TextField
          label="Promo price ($)"
          name="promo"
          inputMode="decimal"
          defaultValue={dollars(plan?.promoPriceCents ?? null)}
        />
        <TextField
          label="Promo ends on"
          name="promoEndsOn"
          type="date"
          defaultValue={plan?.promoEndsOn ?? ''}
        />
      </div>
      <SelectField
        label="Order product"
        name="productId"
        options={productOptions}
        empty="None"
        defaultValue={plan?.productId ?? ''}
        hint="The product a lead for this plan is usually sold as."
      />
      <TextArea
        label="Features"
        name="features"
        defaultValue={plan?.features.join('\n')}
        hint="One per line, up to 20."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Hide after"
          name="validUntil"
          type="date"
          defaultValue={plan?.validUntil ?? ''}
          hint="Leave empty to show it until you turn it off."
        />
        <TextField
          label="Order in its category"
          name="sortOrder"
          type="number"
          min={0}
          defaultValue={plan?.sortOrder}
          hint="Lower numbers show first."
        />
      </div>
      <CheckField label="Show on the website" name="active" defaultChecked={plan?.active ?? true} />
    </>
  );
}

function planBody(read: (name: string) => string | undefined, form: FormData): PlanBody {
  const sortOrder = read('sortOrder');
  return {
    category: read('category') as PlanBody['category'],
    name: read('name') ?? '',
    label: read('label') ?? null,
    badge: read('badge') ?? null,
    monthlyPriceCents: cents(read('monthly')),
    promoPriceCents: centsOrNull(read('promo')),
    promoEndsOn: read('promoEndsOn') ?? null,
    features: (read('features') ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    validUntil: read('validUntil') ?? null,
    productId: read('productId') ?? null,
    active: form.has('active'),
    ...(sortOrder && { sortOrder: Number(sortOrder) }),
  };
}

export function PricingPlansPage() {
  const query = useApi(api.pricingPlans.list);
  const columns = useMemo<ColumnDef<Plan>[]>(
    () => [
      {
        id: 'name',
        header: 'Plan',
        accessorFn: (plan) => `${plan.name} ${plan.label ?? ''}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original: plan } }) => (
          <div className="min-w-44">
            <span className="font-semibold">{plan.name}</span>
            {plan.badge && (
              <span className="ml-2">
                <Tag tone="warning">{plan.badge}</Tag>
              </span>
            )}
            {plan.label && <div className="text-muted">{plan.label}</div>}
          </div>
        ),
      },
      {
        id: 'category',
        header: 'Category',
        accessorFn: (plan) => CATEGORY_LABELS[plan.category],
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: PLAN_CATEGORIES.map(
            (code) => [CATEGORY_LABELS[code], CATEGORY_LABELS[code]] as const,
          ),
        },
      },
      {
        id: 'price',
        header: 'Monthly',
        accessorFn: (plan) => plan.monthlyPriceCents,
        meta: { numeric: true },
        cell: ({ row: { original: plan } }) =>
          plan.promoPriceCents === null ? (
            formatMoney(plan.monthlyPriceCents)
          ) : (
            <span className="whitespace-nowrap">
              <span className="font-semibold">{formatMoney(plan.promoPriceCents)}</span>{' '}
              <s className="text-muted">{formatMoney(plan.monthlyPriceCents)}</s>
            </span>
          ),
      },
      {
        id: 'promoEndsOn',
        header: 'Promo until',
        accessorFn: (plan) => plan.promoEndsOn ?? '',
        cell: ({ row }) => (row.original.promoEndsOn ? formatDate(row.original.promoEndsOn) : '—'),
      },
      {
        id: 'shown',
        header: 'On the website',
        accessorFn: (plan) => (plan.shown ? 'Shown' : 'Hidden'),
        cell: ({ row: { original: plan } }) =>
          plan.shown ? (
            <Tag tone="good">Shown</Tag>
          ) : (
            <Tag>{plan.active ? `Ended ${formatDate(plan.validUntil)}` : 'Turned off'}</Tag>
          ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        meta: { hideable: false, pinned: 'right' },
        cell: ({ row: { original: plan } }) => (
          <div className="flex justify-end">
            <RecordDialog
              endpoint={api.pricingPlans.update}
              button="Edit"
              title={`Edit ${plan.name}`}
              done="Plan saved"
              save="Save plan"
              version={plan.version}
              toRequest={(read, form) => ({
                params: { id: plan.id },
                body: planBody(read, form),
              })}
            >
              <PlanFields plan={plan} />
            </RecordDialog>
          </div>
        ),
      },
    ],
    [],
  );
  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Pricing plans"
          titleAs="h1"
          subtitle="Every price on the website comes from this list. Plans are turned off, never deleted."
          label="Pricing plans"
          gridId="pricing-plans"
          fillHeight
          query={query}
          columns={columns}
          toolbarExtra={
            <RecordDialog
              endpoint={api.pricingPlans.create}
              variant="primary"
              className="h-8 px-2.5 text-xs"
              button="Add plan"
              title="Add a pricing plan"
              done="Plan added"
              save="Add plan"
              toRequest={(read, form) => ({ body: planBody(read, form) })}
            >
              <PlanFields />
            </RecordDialog>
          }
          empty={
            <Empty
              title="No plans yet"
              description="Add the plans the website should show, with their prices."
            />
          }
        />
      </Panel>
    </ViewportPage>
  );
}

const lines = (value: string): string[] =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export function WebsiteSettingsPage() {
  const { data, error, refetch } = useApi(api.siteSettings.get);
  if (error) {
    return (
      <Page title="Website settings">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  if (!data) return <Loading />;
  return <SettingsForm key={data.version} version={data.version} settings={data.settings} />;
}

/** Messages such as new-lead emails that could not be sent, with a way to send them again. */
function Delivery() {
  const { data, error, refetch } = useApi(api.outbox.summary, {}, { refetchInterval: 60_000 });
  const retry = useAction(api.outbox.retry, ['outbox'], () =>
    toast.success('It will be sent again'),
  );
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (!data) return null;
  return (
    <Panel
      title="Email delivery"
      description={`${data.pending} waiting, ${data.failed} failed, ${data.skipped} not sent because no mail server is set.`}
    >
      {data.failedItems.length === 0 ? (
        <p className="text-sm text-muted">Nothing failed.</p>
      ) : (
        <ul className="grid gap-3">
          {data.failedItems.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {item.topic === 'lead.created' ? 'New-lead email' : item.topic},{' '}
                  {formatTime(item.createdAt)}
                </p>
                <p className="text-sm break-words text-critical">{item.lastError}</p>
              </div>
              <Button
                pending={retry.isPending && retry.variables?.request?.params?.id === item.id}
                onClick={() => retry.mutate({ request: { params: { id: item.id } } })}
              >
                Send again
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ErrorNotice error={retry.error} />
    </Panel>
  );
}

function SettingsForm({ version, settings }: { version: number; settings: SiteSettings }) {
  const { can } = useSession();
  const [services, setServices] = useState(() =>
    settings.leadForm.services.map((service) => `${service.code} = ${service.label}`).join('\n'),
  );
  const save = useAction(api.siteSettings.save, ['website'], () =>
    toast.success('Website settings saved'),
  );
  return (
    <Page
      title="Website settings"
      about={
        version === 0
          ? 'Not saved yet: the website shows these starting values.'
          : `Version ${version}. Each save keeps the earlier versions.`
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const read = (name: string) => String(form.get(name) ?? '').trim();
          const orNull = (name: string) => read(name) || null;
          save.mutate({
            request: {
              body: {
                dealerLabel: read('dealerLabel'),
                brandName: orNull('brandName'),
                tagline: orNull('tagline'),
                legalName: orNull('legalName'),
                phone: orNull('phone'),
                email: orNull('email'),
                address: orNull('address'),
                hours: orNull('hours'),
                serviceProvinces: PROVINCES.filter((code) => form.has(`province-${code}`)),
                socialLinks: lines(read('socialLinks')).map((line) => {
                  const [label = '', ...url] = line.split('=');
                  return { label: label.trim(), url: url.join('=').trim() };
                }),
                logoUrl: orNull('logoUrl'),
                faviconUrl: orNull('faviconUrl'),
                colours: { primary: read('primary'), accent: read('accent') },
                footerText: orNull('footerText'),
                disclaimer: orNull('disclaimer'),
                leadForm: {
                  emailRequired: form.has('emailRequired'),
                  services: lines(services).map((line) => {
                    const [code = '', ...label] = line.split('=');
                    return { code: code.trim(), label: label.join('=').trim() };
                  }),
                  consentText: read('consentText'),
                  successMessage: read('successMessage'),
                  notifyEmails: lines(read('notifyEmails')),
                },
                turnstileSiteKey: orNull('turnstileSiteKey'),
                statusLookup: {
                  enabled: form.has('statusLookupEnabled'),
                  intro: orNull('statusLookupIntro'),
                },
                recruitment: {
                  enabled: form.has('recruitmentEnabled'),
                  intro: orNull('recruitmentIntro'),
                  consentText: read('recruitmentConsent'),
                  successMessage: read('recruitmentSuccess'),
                },
              },
            },
            version,
          });
        }}
      >
        <Panel title="Business">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Dealer line"
              name="dealerLabel"
              defaultValue={settings.dealerLabel}
              hint="Shown on every page. Text only; the provider logo is not used."
              required
            />
            <TextField
              label="Name on the website"
              name="brandName"
              defaultValue={settings.brandName ?? ''}
              hint="Shown in the header. Empty: the legal name."
            />
            <TextField
              label="Legal name"
              name="legalName"
              defaultValue={settings.legalName ?? ''}
            />
            <TextField
              label="Tagline"
              name="tagline"
              defaultValue={settings.tagline ?? ''}
              hint="A short line in the footer."
            />
            <TextField label="Phone" name="phone" type="tel" defaultValue={settings.phone ?? ''} />
            <TextField
              label="Email"
              name="email"
              type="email"
              defaultValue={settings.email ?? ''}
            />
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <TextArea label="Address" name="address" defaultValue={settings.address ?? ''} />
            <TextArea label="Hours" name="hours" defaultValue={settings.hours ?? ''} />
          </div>
          <fieldset className="mt-4 grid gap-2">
            <legend className="mb-1 font-medium">Provinces you serve</legend>
            <p className="text-muted">
              The lead form offers only these. None ticked: every province.
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {PROVINCES.map((code) => (
                <CheckField
                  key={code}
                  label={code}
                  name={`province-${code}`}
                  defaultChecked={settings.serviceProvinces.includes(code)}
                />
              ))}
            </div>
          </fieldset>
        </Panel>
        <Panel title="Look">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Logo address"
              name="logoUrl"
              type="url"
              defaultValue={settings.logoUrl ?? ''}
            />
            <TextField
              label="Favicon address"
              name="faviconUrl"
              type="url"
              defaultValue={settings.faviconUrl ?? ''}
            />
            <TextField
              label="Main colour"
              name="primary"
              type="color"
              defaultValue={settings.colours.primary}
            />
            <TextField
              label="Accent colour"
              name="accent"
              type="color"
              defaultValue={settings.colours.accent}
            />
          </div>
          <TextArea
            className="mt-4"
            label="Social links"
            name="socialLinks"
            defaultValue={settings.socialLinks
              .map((link) => `${link.label} = ${link.url}`)
              .join('\n')}
            hint="One per line: Name = https://…"
          />
        </Panel>
        <Panel title="Footer">
          <div className="grid gap-4">
            <TextArea
              label="Footer text"
              name="footerText"
              defaultValue={settings.footerText ?? ''}
            />
            <TextArea
              label="Legal disclaimer"
              name="disclaimer"
              defaultValue={settings.disclaimer ?? ''}
            />
          </div>
        </Panel>
        <Panel title="Lead form">
          <div className="grid gap-4">
            <CheckField
              label="Email is required"
              name="emailRequired"
              defaultChecked={settings.leadForm.emailRequired}
            />
            <TextArea
              label="Services to choose from"
              value={services}
              onChange={(event) => setServices(event.target.value)}
              hint="One per line: code = Label. Codes use small letters, digits and underscores, and are what the inbox filters by."
            />
            <TextArea
              label="Consent text"
              name="consentText"
              defaultValue={settings.leadForm.consentText}
              hint="Shown beside the checkbox. Each lead keeps the text the person agreed to."
              required
            />
            <TextField
              label="Message after sending"
              name="successMessage"
              defaultValue={settings.leadForm.successMessage}
              required
            />
            <TextArea
              label="Email new leads to"
              name="notifyEmails"
              defaultValue={settings.leadForm.notifyEmails.join('\n')}
              hint="One address per line. Empty: everyone who manages users. Email needs SMTP settings on the server."
            />
            <TextField
              label="Cloudflare Turnstile site key"
              name="turnstileSiteKey"
              defaultValue={settings.turnstileSiteKey ?? ''}
              hint="Turnstile works only when the server also has TURNSTILE_SECRET. Clear it to turn the check off. It protects every form on the website."
            />
          </div>
        </Panel>
        <Panel title="Order status page">
          <div className="grid gap-4">
            <CheckField
              label="Customers can look up an order"
              name="statusLookupEnabled"
              defaultChecked={settings.statusLookup.enabled}
            />
            <p className="max-w-prose text-sm text-muted">
              Shows the page /order-status. A customer types the account number and the postal code
              of the service address, and sees only the stage and the install date. Five wrong tries
              for one account lock it for an hour.
            </p>
            <TextArea
              label="Text above the form"
              name="statusLookupIntro"
              defaultValue={settings.statusLookup.intro ?? ''}
            />
          </div>
        </Panel>
        <Panel title="Become an agent">
          <div className="grid gap-4">
            <CheckField
              label="Take applications from people who want to sell"
              name="recruitmentEnabled"
              defaultChecked={settings.recruitment.enabled}
            />
            <p className="max-w-prose text-sm text-muted">
              Shows the page /become-an-agent. Applications arrive in Applicants.
            </p>
            <TextArea
              label="Text above the form"
              name="recruitmentIntro"
              defaultValue={settings.recruitment.intro ?? ''}
              hint="What the work is, how it pays and who it suits."
            />
            <TextArea
              label="Consent text"
              name="recruitmentConsent"
              defaultValue={settings.recruitment.consentText}
              hint="Shown beside the checkbox. Each application keeps the text the person agreed to."
              required
            />
            <TextField
              label="Message after sending"
              name="recruitmentSuccess"
              defaultValue={settings.recruitment.successMessage}
              required
            />
          </div>
        </Panel>
        <ErrorNotice error={save.error} />
        <div>
          <Button type="submit" variant="primary" pending={save.isPending}>
            Save settings
          </Button>
        </div>
      </form>
      {can('users.manage') && <Delivery />}
    </Page>
  );
}

const TONE_OPTIONS: Option[] = [
  ['neutral', 'Grey'],
  ['good', 'Green'],
  ['warning', 'Amber'],
  ['critical', 'Red'],
];
const STAGE_LABELS: Readonly<Record<LeadStatus['stage'], string>> = {
  new: 'New',
  working: 'In progress',
  converted: 'Converted',
  closed: 'Closed',
};

export function LeadStatusesPage() {
  const { can } = useSession();
  const canManage = can('reference.manage');
  const query = useApi(api.leadStatuses.list);
  const columns = useMemo<ColumnDef<LeadStatus>[]>(
    () => [
      {
        id: 'name',
        header: 'Status',
        accessorKey: 'name',
        meta: { hideable: false },
        cell: ({ row: { original: status } }) => (
          <span className="flex items-center gap-2">
            <Tag tone={status.tone}>{status.name}</Tag>
            {status.isDefault && <span className="text-xs text-muted">Default of its stage</span>}
          </span>
        ),
      },
      {
        id: 'stage',
        header: 'Means',
        accessorFn: (status) => STAGE_LABELS[status.stage],
      },
      {
        id: 'active',
        header: 'In use',
        accessorFn: (status) => (status.active ? 'Active' : 'Retired'),
        cell: ({ row }) =>
          row.original.active ? <Tag tone="good">Active</Tag> : <Tag>Retired</Tag>,
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original: status } }) => (
                <div className="flex justify-end">
                  <RecordDialog
                    endpoint={api.leadStatuses.update}
                    button="Edit"
                    title={`Edit ${status.name}`}
                    done="Status saved"
                    save="Save status"
                    version={status.version}
                    toRequest={(read, form) => ({
                      params: { id: status.id },
                      body: {
                        name: read('name'),
                        tone: read('tone') as LeadStatus['tone'],
                        sortOrder: Number(read('sortOrder') ?? status.sortOrder),
                        active: form.has('active'),
                        ...(form.has('isDefault') && { isDefault: true as const }),
                      },
                    })}
                  >
                    <TextField label="Name" name="name" defaultValue={status.name} required />
                    <SelectField
                      label="Colour"
                      name="tone"
                      options={TONE_OPTIONS}
                      defaultValue={status.tone}
                    />
                    <TextField
                      label="Order"
                      name="sortOrder"
                      type="number"
                      min={0}
                      defaultValue={status.sortOrder}
                    />
                    <CheckField
                      label="Can be chosen"
                      name="active"
                      defaultChecked={status.active}
                    />
                    {!status.isDefault && (
                      <CheckField
                        label={`Make it the default of ${STAGE_LABELS[status.stage]}`}
                        name="isDefault"
                      />
                    )}
                  </RecordDialog>
                </div>
              ),
            } satisfies ColumnDef<LeadStatus>,
          ]
        : []),
    ],
    [canManage],
  );
  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Lead statuses"
          titleAs="h1"
          subtitle="Names are yours to change. What a status means comes from its stage, which is fixed."
          label="Lead statuses"
          gridId="lead-statuses"
          fillHeight
          query={query}
          columns={columns}
          toolbarExtra={
            canManage && (
              <RecordDialog
                endpoint={api.leadStatuses.create}
                variant="primary"
                className="h-8 px-2.5 text-xs"
                button="Add status"
                title="Add a lead status"
                done="Status added"
                save="Add status"
                toRequest={(read) => ({
                  body: {
                    code: read('code') ?? '',
                    name: read('name') ?? '',
                    stage: read('stage') as LeadStatus['stage'],
                    tone: read('tone') as LeadStatus['tone'],
                  },
                })}
              >
                <TextField label="Name" name="name" required />
                <TextField
                  label="Code"
                  name="code"
                  hint="Small letters, digits and underscores. It cannot change later."
                  required
                />
                <SelectField
                  label="Means"
                  name="stage"
                  options={(['new', 'working', 'closed'] as const).map((stage) => [
                    stage,
                    STAGE_LABELS[stage],
                  ])}
                  hint="Converted is reached only by creating an order."
                />
                <SelectField label="Colour" name="tone" options={TONE_OPTIONS} />
              </RecordDialog>
            )
          }
          empty={<Empty title="No lead statuses" />}
        />
      </Panel>
    </ViewportPage>
  );
}
