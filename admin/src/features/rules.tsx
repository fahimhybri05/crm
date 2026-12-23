'use client';

import { api, type ResponseOf } from '@crm/contracts';
import {
  COMMISSION_STATUSES,
  NOTIFICATION_KINDS,
  type BusinessPolicy,
  type OrderType,
} from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import Link from 'next/link';
import { DataTable } from '@/components/data-table';
import { COMMISSION_LABELS } from '@/components/line-status';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { NOTIFICATION_LABELS } from './notification-settings';
import { ORDER_TYPE_OPTIONS } from './order-board-tools';

type Version = ResponseOf<typeof api.policies.list>['items'][number];
type ChoiceRule =
  | 'agentCredit'
  | 'bookingContact'
  | 'sameAccountOrders'
  | 'businessNumberMeaning'
  | 'cancelledMissingCommission';

const CHOICES: {
  [K in ChoiceRule]: { label: string; options: readonly (readonly [BusinessPolicy[K], string])[] };
} = {
  agentCredit: {
    label: 'When the portal login and the agent differ, credit goes to',
    options: [
      ['admin_decides', 'Whoever an admin chooses'],
      ['folder', 'The agent on the order'],
      ['portal_login', 'The owner of the login'],
    ],
  },
  bookingContact: {
    label: 'A booked order needs',
    options: [
      ['phone_and_email', 'Phone and email'],
      ['phone', 'Phone'],
      ['either', 'Phone or email'],
      ['none', 'No contact details'],
    ],
  },
  sameAccountOrders: {
    label: 'A second order on the same account is',
    options: [
      ['linked_only', 'Allowed only as a renewal or add-on'],
      ['warn', 'Allowed, with a warning'],
      ['block', 'Never allowed'],
    ],
  },
  businessNumberMeaning: {
    label: 'A number such as K1234567 is',
    options: [
      ['unconfirmed', 'Not confirmed yet'],
      ['order_number', 'An order number'],
      ['account_number', 'An account number'],
    ],
  },
  cancelledMissingCommission: {
    label: 'A cancelled order marked MISSING is',
    options: [
      ['void', 'Not owed'],
      ['missing', 'Owed and missing'],
    ],
  },
};
const COMMISSION_OPTIONS: Option[] = COMMISSION_STATUSES.map((s) => [s, COMMISSION_LABELS[s]]);

export function RulesPage() {
  const { can } = useSession();
  const canEdit = can('policies.manage');
  const { data, error, refetch } = useApi(api.policies.list);
  if (error) {
    return (
      <Page title="Business rules">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  const latest = data?.items[0];
  if (!data || !latest) return <Loading />;
  return (
    <Page
      title="Business rules"
      about="Each change is saved as a new version with a start date. Orders that exist keep their history."
    >
      <RulesForm key={latest.version} latest={latest} canEdit={canEdit} />
      <Panel title="Versions">
        <ol className="grid gap-4">
          {data.items.map((version) => (
            <li key={version.version} className="grid gap-0.5">
              <p className="font-semibold">
                Version {version.version}, from {formatDate(version.effectiveFrom)}{' '}
                {version.version === data.currentVersion && <Tag tone="good">In force</Tag>}
              </p>
              <p>{version.reason}</p>
              <p className="text-sm text-muted">
                {formatTime(version.createdAt)}, {version.createdBy}
              </p>
            </li>
          ))}
        </ol>
      </Panel>
    </Page>
  );
}

function RulesForm({ latest, canEdit }: { latest: Version; canEdit: boolean }) {
  const { today } = useSession();
  const [config, setConfig] = useState(latest.config);
  const save = useAction(
    api.policies.create,
    ['policies', 'orders', 'exceptions', api.commission.month.tag],
    ({ version }) => {
      toast.success(`Version ${version} saved`);
    },
  );
  const change = (update: Partial<BusinessPolicy>) => setConfig({ ...config, ...update });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEdit) return;
    const form = new FormData(event.currentTarget);
    save.mutate({
      request: {
        body: {
          config,
          effectiveFrom: String(form.get('effectiveFrom')),
          reason: String(form.get('reason')),
        },
      },
    });
  };
  const isChanged = JSON.stringify(config) !== JSON.stringify(latest.config);
  return (
    <form className="grid gap-5" onSubmit={submit}>
      <Panel title="Orders and commission">
        <div className="grid gap-4 md:grid-cols-2">
          {(Object.keys(CHOICES) as ChoiceRule[]).map((name) => (
            <SelectField
              key={name}
              label={CHOICES[name].label}
              options={CHOICES[name].options}
              value={config[name]}
              disabled={!canEdit}
              onChange={(event) => change({ [name]: event.target.value })}
            />
          ))}
          <WholeNumberField
            label="Commission is missing after (days from install)"
            value={config.missingAfterDays}
            disabled={!canEdit}
            onChange={(missingAfterDays) => change({ missingAfterDays })}
          />
          <WholeNumberField
            label="Warn when not installed after (days from sale)"
            value={config.stalledInstallAfterDays}
            disabled={!canEdit}
            onChange={(stalledInstallAfterDays) => change({ stalledInstallAfterDays })}
          />
          <SelectField
            label="When the provider claws an order back, the agent's pay for it is"
            options={[
              ['deduct', 'Taken back in that month'],
              ['keep', 'Kept by the agent'],
            ]}
            value={config.agentCommission.clawback}
            disabled={!canEdit}
            onChange={(event) =>
              change({
                agentCommission: {
                  clawback: event.target.value as BusinessPolicy['agentCommission']['clawback'],
                },
              })
            }
          />
        </div>
      </Panel>
      <Panel
        title="Install dates"
        description="A new order suggests its install date as the sale date plus these days. People can still pick another date."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ORDER_TYPE_OPTIONS.map(([type, label]) => (
            <WholeNumberField
              key={type}
              label={`${label} (days after sale)`}
              min={0}
              value={config.installOffsetDays[type as OrderType]}
              disabled={!canEdit}
              onChange={(days) =>
                change({ installOffsetDays: { ...config.installOffsetDays, [type]: days } })
              }
            />
          ))}
        </div>
      </Panel>
      <Panel
        title="Leads and emails"
        description="A lead with the phone or email of a lead from the last days set here is flagged as a possible duplicate. The install-tomorrow email goes out once a day, from the hour set here (business time). Each user can still switch any email on or off under Your account."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <WholeNumberField
            label="Duplicate window (days)"
            min={0}
            value={config.leads.duplicateWindowDays}
            disabled={!canEdit}
            onChange={(days) => change({ leads: { duplicateWindowDays: days } })}
          />
          <SelectField
            label="Install-tomorrow email from"
            value={String(config.notifications.installDigestHour)}
            disabled={!canEdit}
            options={HOURS}
            onChange={(event) =>
              change({
                notifications: {
                  ...config.notifications,
                  installDigestHour: Number(event.target.value),
                },
              })
            }
          />
        </div>
        <fieldset className="mt-5 grid gap-3">
          <legend className="mb-2 text-sm font-semibold">
            Emails on for users who have not chosen
          </legend>
          {NOTIFICATION_KINDS.map((kind) => (
            <CheckField
              key={kind}
              label={NOTIFICATION_LABELS[kind].label}
              checked={config.notifications.emailDefaults[kind]}
              disabled={!canEdit}
              onChange={(event) =>
                change({
                  notifications: {
                    ...config.notifications,
                    emailDefaults: {
                      ...config.notifications.emailDefaults,
                      [kind]: event.target.checked,
                    },
                  },
                })
              }
            />
          ))}
        </fieldset>
      </Panel>
      <Panel
        title="Order status page"
        description="How much guessing the website's order status page allows. Every try counts, including refused ones; a try that finds an order is not a failure. Past a limit, lookups for that account number, or from that address, are refused until the failures of the window have passed. Someone typing a customer's number with wrong postal codes locks that customer out too, so keep the account limit low but not tiny."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <WholeNumberField
            label="Failed tries per account number"
            max={100}
            value={config.statusLookup.failuresPerAccount}
            disabled={!canEdit}
            onChange={(value) =>
              change({ statusLookup: { ...config.statusLookup, failuresPerAccount: value } })
            }
          />
          <WholeNumberField
            label="Failed tries per address"
            max={1000}
            value={config.statusLookup.failuresPerClient}
            disabled={!canEdit}
            onChange={(value) =>
              change({ statusLookup: { ...config.statusLookup, failuresPerClient: value } })
            }
          />
          <WholeNumberField
            label="Window (minutes)"
            min={5}
            max={1440}
            value={config.statusLookup.windowMinutes}
            disabled={!canEdit}
            onChange={(value) =>
              change({ statusLookup: { ...config.statusLookup, windowMinutes: value } })
            }
          />
          <WholeNumberField
            label="Orders shown at most"
            max={20}
            value={config.statusLookup.maxOrders}
            disabled={!canEdit}
            onChange={(value) =>
              change({ statusLookup: { ...config.statusLookup, maxOrders: value } })
            }
          />
        </div>
      </Panel>
      <Panel
        title="Personal data retention"
        description={
          <>
            How long personal data is kept before it is listed for purging on the{' '}
            <Link href="/retention" className="underline underline-offset-2">
              Retention
            </Link>{' '}
            page. A purge blanks names, contact details, addresses, notes and files; orders and
            amounts stay. Nothing is purged until a Super Admin confirms the list, and only while
            the purge is switched on. A purge cannot be undone except from a backup.
          </>
        }
      >
        <div className="grid gap-4">
          <CheckField
            label="Allow the scheduled purge"
            checked={config.retention.enabled}
            disabled={!canEdit}
            onChange={(event) =>
              change({ retention: { ...config.retention, enabled: event.target.checked } })
            }
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <WholeNumberField
              label="Customers: months after their last order ended"
              min={12}
              max={240}
              value={config.retention.customerMonths}
              disabled={!canEdit}
              onChange={(value) =>
                change({ retention: { ...config.retention, customerMonths: value } })
              }
            />
            <WholeNumberField
              label="Leads never converted: months after their last change"
              max={240}
              value={config.retention.leadMonths}
              disabled={!canEdit}
              onChange={(value) =>
                change({ retention: { ...config.retention, leadMonths: value } })
              }
            />
            <WholeNumberField
              label="Agent applications not accepted: months after their last change"
              max={240}
              value={config.retention.applicantMonths}
              disabled={!canEdit}
              onChange={(value) =>
                change({ retention: { ...config.retention, applicantMonths: value } })
              }
            />
            <WholeNumberField
              label="Uploaded files: months after upload"
              max={240}
              value={config.retention.agreementMonths}
              disabled={!canEdit}
              onChange={(value) =>
                change({ retention: { ...config.retention, agreementMonths: value } })
              }
            />
            <WholeNumberField
              label="Imported order files: months after import"
              min={12}
              max={240}
              value={config.retention.importMonths}
              disabled={!canEdit}
              onChange={(value) =>
                change({ retention: { ...config.retention, importMonths: value } })
              }
            />
            <WholeNumberField
              label="Commission statements: months after upload"
              min={12}
              max={240}
              value={config.retention.statementMonths}
              disabled={!canEdit}
              onChange={(value) =>
                change({ retention: { ...config.retention, statementMonths: value } })
              }
            />
            <WholeNumberField
              label="Order status lookup log: days kept"
              min={7}
              max={365}
              value={config.retention.lookupLogDays}
              disabled={!canEdit}
              onChange={(value) =>
                change({ retention: { ...config.retention, lookupLogDays: value } })
              }
            />
          </div>
        </div>
      </Panel>
      <Panel
        title="Commission statements"
        description="How an uploaded commission statement is read. A line of $0 is cancelled or clawed back only when its memo holds one of these words; case is ignored and clawback words are checked first. A $0 line with neither is listed for review. Nothing is set to cancelled by a statement; those orders are listed for a person to decide."
      >
        <div className="grid gap-4 md:grid-cols-3">
          <KeywordField
            label="Cancelled when the memo says"
            value={config.reconciliation.cancelKeywords}
            disabled={!canEdit}
            onChange={(cancelKeywords) =>
              change({ reconciliation: { ...config.reconciliation, cancelKeywords } })
            }
          />
          <KeywordField
            label="Clawed back when the memo says"
            value={config.reconciliation.clawbackKeywords}
            disabled={!canEdit}
            onChange={(clawbackKeywords) =>
              change({ reconciliation: { ...config.reconciliation, clawbackKeywords } })
            }
          />
          <TextField
            label="Flag a payment that differs from the expected commission by more than ($)"
            type="number"
            min={0}
            max={10000}
            step={0.01}
            required
            disabled={!canEdit}
            value={
              Number.isNaN(config.reconciliation.varianceToleranceCents)
                ? ''
                : config.reconciliation.varianceToleranceCents / 100
            }
            onChange={(event) =>
              change({
                reconciliation: {
                  ...config.reconciliation,
                  // An empty field stays empty, so the form refuses to save it.
                  varianceToleranceCents: Math.round(event.target.valueAsNumber * 100),
                },
              })
            }
          />
        </div>
      </Panel>
      <CommissionRules
        value={config.commission}
        canEdit={canEdit}
        onChange={(commission) => change({ commission })}
      />
      <PayValues
        map={config.legacyPayoutMap}
        canEdit={canEdit}
        onChange={(legacyPayoutMap) => change({ legacyPayoutMap })}
      />
      {canEdit && isChanged && (
        <Panel title="Save as a new version">
          <div className="grid max-w-xl gap-4">
            <TextField
              label="In force from"
              name="effectiveFrom"
              type="date"
              min={today}
              defaultValue={today}
              required
            />
            <TextArea
              label="Why is this changing?"
              name="reason"
              hint="For example, who confirmed it and when."
              required
            />
            <ErrorNotice error={save.error} />
            <div className="flex gap-2">
              <Button type="submit" variant="primary" pending={save.isPending}>
                Save new version
              </Button>
              <Button onClick={() => setConfig(latest.config)}>Discard changes</Button>
            </div>
          </div>
        </Panel>
      )}
    </form>
  );
}

type CommissionPolicy = BusinessPolicy['commission'];

/** Start date, what the dealer tier counts, and the install count each tier starts at. */
function CommissionRules({
  value,
  canEdit,
  onChange,
}: {
  value: CommissionPolicy;
  canEdit: boolean;
  onChange: (value: CommissionPolicy) => void;
}) {
  const minimums = value.tierMinimums;
  const setMinimum = (index: number, count: number) =>
    onChange({
      ...value,
      tierMinimums: minimums.map((minimum, at) => (at === index ? count : minimum)),
    });
  return (
    <Panel
      title="Commission lines"
      description="Installs from the start date get commission lines by themselves. Earlier months come in only when someone recalculates them. The tier of a month comes from its install count; each tier after the first starts at the count shown, which must rise from tier to tier."
    >
      <div className="grid gap-4">
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            label="Commission lines start on"
            type="date"
            value={value.startsOn ?? ''}
            disabled={!canEdit}
            required={value.startsOn !== null}
            hint={value.startsOn === null ? 'Set by the system on the first run.' : undefined}
            onChange={(event) => onChange({ ...value, startsOn: event.target.value || null })}
          />
          <SelectField
            label="The dealer tier counts"
            options={[
              ['orders', 'Installed orders'],
              ['lines', 'Installed product lines'],
            ]}
            value={value.tierCountUnit}
            disabled={!canEdit}
            onChange={(event) =>
              onChange({
                ...value,
                tierCountUnit: event.target.value as CommissionPolicy['tierCountUnit'],
              })
            }
          />
        </div>
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-sm font-medium">Tiers</legend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {minimums.map((minimum, index) =>
              index === 0 ? (
                <TextField
                  key="tier-1"
                  label="Tier 1 starts at"
                  value="0 installs"
                  disabled
                  readOnly
                />
              ) : (
                <TextField
                  key={`tier-${index + 1}`}
                  label={`Tier ${index + 1} starts at`}
                  type="number"
                  min={(minimums[index - 1] ?? 0) + 1}
                  required
                  disabled={!canEdit}
                  value={Number.isNaN(minimum) ? '' : minimum}
                  onChange={(event) => setMinimum(index, event.target.valueAsNumber)}
                />
              ),
            )}
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={minimums.length >= 10}
                onClick={() =>
                  onChange({
                    ...value,
                    tierMinimums: [...minimums, (minimums.at(-1) ?? 0) + 50],
                  })
                }
              >
                Add a tier
              </Button>
              <Button
                disabled={minimums.length <= 1}
                onClick={() => onChange({ ...value, tierMinimums: minimums.slice(0, -1) })}
              >
                Remove tier {minimums.length}
              </Button>
            </div>
          )}
        </fieldset>
        <div className="grid gap-4 md:grid-cols-2">
          <SelectField
            label="Amounts typed on a mobile line are"
            options={[
              ['line', 'For the whole line'],
              ['unit', 'Per unit (times the quantity)'],
            ]}
            value={value.manualAmounts.per}
            disabled={!canEdit}
            onChange={(event) =>
              onChange({
                ...value,
                manualAmounts: {
                  ...value.manualAmounts,
                  per: event.target.value as CommissionPolicy['manualAmounts']['per'],
                },
              })
            }
          />
          <SelectField
            label="The month's multiplier on a typed agent amount"
            options={[
              ['yes', 'Applies'],
              ['no', 'Does not apply'],
            ]}
            value={value.manualAmounts.agentMultiplier ? 'yes' : 'no'}
            disabled={!canEdit}
            onChange={(event) =>
              onChange({
                ...value,
                manualAmounts: {
                  ...value.manualAmounts,
                  agentMultiplier: event.target.value === 'yes',
                },
              })
            }
          />
        </div>
        <SuggestionRules
          rules={value.multiplierSuggestions}
          canEdit={canEdit}
          onChange={(multiplierSuggestions) => onChange({ ...value, multiplierSuggestions })}
        />
      </div>
    </Panel>
  );
}

type SuggestionRule = CommissionPolicy['multiplierSuggestions'][number];
const MAX_SUGGESTION_RULES = 20;

/**
 * Bonus multipliers to suggest when the team reaches an install count (spec §7.4). They only
 * show a banner on the Commission month page; the Super Admin still confirms each one there.
 */
function SuggestionRules({
  rules,
  canEdit,
  onChange,
}: {
  rules: readonly SuggestionRule[];
  canEdit: boolean;
  onChange: (rules: SuggestionRule[]) => void;
}) {
  const sources = useApi(api.reference.sources, {}, { staleTime: 5 * 60_000 });
  const sourceOptions = useMemo<Option[]>(
    () => (sources.data?.items ?? []).map((source) => [source.code, source.name] as const),
    [sources.data],
  );
  const set = (index: number, change: Partial<SuggestionRule>) =>
    onChange(rules.map((rule, at) => (at === index ? { ...rule, ...change } : rule)));
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm font-medium">Suggested bonus multipliers</legend>
      <p className="text-sm text-muted">
        When the month&apos;s install count reaches a number below, the Commission month page
        suggests the multiplier for every agent who earns a payout. Nothing is applied until someone
        confirms it there. Per source, only the highest number reached is suggested.
      </p>
      {rules.length === 0 && <p className="text-sm text-muted">No suggestions are set.</p>}
      {rules.map((rule, index) => (
        <div
          key={index}
          className="grid items-end gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]"
        >
          <TextField
            label="From installs"
            type="number"
            min={1}
            required
            disabled={!canEdit}
            value={Number.isNaN(rule.fromInstalls) ? '' : rule.fromInstalls}
            onChange={(event) => set(index, { fromInstalls: event.target.valueAsNumber })}
          />
          <TextField
            label="Multiply pay by"
            type="number"
            step="0.0001"
            min="0.0001"
            max="10"
            required
            disabled={!canEdit}
            value={Number.isNaN(rule.basisPoints) ? '' : rule.basisPoints / 10_000}
            onChange={(event) =>
              set(index, { basisPoints: Math.round(event.target.valueAsNumber * 10_000) })
            }
          />
          <SelectField
            label="Source"
            options={sourceOptions}
            empty="Every source"
            disabled={!canEdit}
            value={rule.sourceCode ?? ''}
            onChange={(event) => set(index, { sourceCode: event.target.value || null })}
          />
          {canEdit && (
            <Button
              aria-label={`Remove the suggestion from ${rule.fromInstalls} installs`}
              onClick={() => onChange(rules.filter((_, at) => at !== index))}
            >
              Remove
            </Button>
          )}
        </div>
      ))}
      {canEdit && (
        <div>
          <Button
            disabled={rules.length >= MAX_SUGGESTION_RULES}
            onClick={() =>
              onChange([...rules, { fromInstalls: 250, basisPoints: 15_000, sourceCode: null }])
            }
          >
            Add a suggestion
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/** 0 to 23 as "12 a.m." … "11 p.m.". */
const HOURS: [string, string][] = Array.from({ length: 24 }, (_, hour) => [
  String(hour),
  `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'a.m.' : 'p.m.'}`,
]);

/** A list of words typed with commas between them. The text is kept while typing. */
function KeywordField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: readonly string[];
  disabled: boolean;
  onChange: (value: string[]) => void;
}) {
  const [text, setText] = useState(value.join(', '));
  return (
    <TextField
      label={label}
      hint="Separate words with commas. Each word needs at least 3 letters."
      disabled={disabled}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(
          event.target.value
            .split(',')
            .map((word) => word.trim())
            .filter((word) => word !== '')
            .slice(0, 30),
        );
      }}
    />
  );
}

function WholeNumberField({
  label,
  min = 1,
  max = 365,
  value,
  disabled,
  onChange,
}: {
  label: string;
  min?: number;
  max?: number;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <TextField
      label={label}
      type="number"
      min={min}
      max={max}
      required
      disabled={disabled}
      value={Number.isNaN(value) ? '' : value}
      onChange={(event) => onChange(event.target.valueAsNumber)}
    />
  );
}

type PayMap = BusinessPolicy['legacyPayoutMap'];
interface PayRow {
  value: string;
  meaning: PayMap[string];
}

function PayValues({
  map,
  canEdit,
  onChange,
}: {
  map: PayMap;
  canEdit: boolean;
  onChange: (map: PayMap) => void;
}) {
  const rows = useMemo<PayRow[]>(
    () => Object.entries(map).map(([value, meaning]) => ({ value, meaning })),
    [map],
  );

  const columns = useMemo<ColumnDef<PayRow>[]>(
    () => [
      {
        id: 'value',
        header: 'Value in the file',
        accessorKey: 'value',
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row }) => <span className="font-medium">{row.original.value}</span>,
      },
      {
        id: 'meaning',
        header: 'Meaning',
        accessorFn: (row) => COMMISSION_LABELS[row.meaning.commission],
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: COMMISSION_OPTIONS.map(([, label]) => [label, label] as const),
        },
        cell: ({ row: { original } }) => (
          <SelectField
            compact
            className="min-w-36"
            label={`Meaning of ${original.value}`}
            options={COMMISSION_OPTIONS}
            value={original.meaning.commission}
            disabled={!canEdit}
            onChange={(event) =>
              onChange({
                ...map,
                [original.value]: {
                  ...original.meaning,
                  commission: event.target.value as PayMap[string]['commission'],
                },
              })
            }
          />
        ),
      },
      {
        id: 'isRenewal',
        header: 'Renewal',
        accessorFn: (row) => (row.meaning.isRenewal ? 'Yes' : 'No'),
        meta: {
          filterVariant: 'singleSelect',
          filterOptions: [
            ['Yes', 'Renewal'],
            ['No', 'Not renewal'],
          ],
        },
        cell: ({ row: { original } }) => (
          <input
            type="checkbox"
            className="size-4 accent-primary"
            aria-label={`${original.value} is a renewal`}
            checked={original.meaning.isRenewal}
            disabled={!canEdit}
            onChange={(event) =>
              onChange({
                ...map,
                [original.value]: { ...original.meaning, isRenewal: event.target.checked },
              })
            }
          />
        ),
      },
      {
        id: 'confirmed',
        header: 'Confirmed',
        accessorFn: (row) => (row.meaning.confirmed ? 'Confirmed' : 'Unconfirmed'),
        meta: {
          filterVariant: 'singleSelect',
          filterOptions: [
            ['Confirmed', 'Confirmed'],
            ['Unconfirmed', 'Unconfirmed'],
          ],
        },
        cell: ({ row: { original } }) => (
          <input
            type="checkbox"
            className="size-4 accent-primary"
            aria-label={`${original.value} is confirmed`}
            checked={original.meaning.confirmed}
            disabled={!canEdit}
            onChange={(event) =>
              onChange({
                ...map,
                [original.value]: { ...original.meaning, confirmed: event.target.checked },
              })
            }
          />
        ),
      },
    ],
    [canEdit, map, onChange],
  );

  return (
    <Panel flush>
      <DataTable
        title="Pay values in the spreadsheets"
        subtitle="A value that is not confirmed needs a Super Admin’s approval each time it is imported."
        label="Pay values in the spreadsheets"
        gridId="rules-pay-values"
        maxHeight="max-h-[28rem]"
        query={{
          data: { items: rows },
          error: null,
          isPending: false,
          isPlaceholderData: false,
          refetch: () => undefined,
        }}
        columns={columns}
        initialDensity="compact"
        enableColumnSettings={false}
        empty={<Empty title="No spreadsheet pay mappings configured" />}
      />
    </Panel>
  );
}
