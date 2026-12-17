'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { COMMISSION_STATUSES, type BusinessPolicy } from '@crm/domain';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { COMMISSION_LABELS } from '@/components/line-status';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Loading, Tag } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { useSession } from '@/lib/session';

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
const PAY_VALUE_COLUMNS = ['Value in the file', 'Meaning', 'Renewal', 'Confirmed'];

export function RulesPage() {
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
      <RulesForm key={latest.version} latest={latest} />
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

function RulesForm({ latest }: { latest: Version }) {
  const { today } = useSession();
  const [config, setConfig] = useState(latest.config);
  const save = useAction(
    api.policies.create,
    ['policies', 'orders', 'exceptions'],
    ({ version }) => {
      toast.success(`Version ${version} saved`);
    },
  );
  const change = (update: Partial<BusinessPolicy>) => setConfig({ ...config, ...update });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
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
              onChange={(event) => change({ [name]: event.target.value })}
            />
          ))}
          <DaysField
            label="Commission is missing after (days from install)"
            value={config.missingAfterDays}
            onChange={(missingAfterDays) => change({ missingAfterDays })}
          />
          <DaysField
            label="Warn when not installed after (days from sale)"
            value={config.stalledInstallAfterDays}
            onChange={(stalledInstallAfterDays) => change({ stalledInstallAfterDays })}
          />
        </div>
      </Panel>
      <PayValues
        map={config.legacyPayoutMap}
        onChange={(legacyPayoutMap) => change({ legacyPayoutMap })}
      />
      {isChanged && (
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

function DaysField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <TextField
      label={label}
      type="number"
      min={1}
      required
      value={Number.isNaN(value) ? '' : value}
      onChange={(event) => onChange(event.target.valueAsNumber)}
    />
  );
}

type PayMap = BusinessPolicy['legacyPayoutMap'];

function PayValues({ map, onChange }: { map: PayMap; onChange: (map: PayMap) => void }) {
  const change = (value: string, update: Partial<PayMap[string]>) => {
    const meaning = map[value];
    if (meaning) onChange({ ...map, [value]: { ...meaning, ...update } });
  };
  return (
    <Panel title="Pay values in the spreadsheets">
      <p className="mb-3 max-w-prose text-muted">
        A value that is not confirmed needs a Super Admin’s approval each time it is imported.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full max-w-3xl text-left">
          <thead className="text-muted">
            <tr>
              {PAY_VALUE_COLUMNS.map((name) => (
                <th key={name} scope="col" className="py-2 pr-4 font-medium">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(map).map(([value, meaning]) => (
              <tr key={value} className="border-t">
                <th scope="row" className="py-2 pr-4 font-medium">
                  {value}
                </th>
                <td className="py-2 pr-4">
                  <SelectField
                    compact
                    className="min-w-36"
                    label={`Meaning of ${value}`}
                    options={COMMISSION_OPTIONS}
                    value={meaning.commission}
                    onChange={(event) =>
                      change(value, {
                        commission: event.target.value as PayMap[string]['commission'],
                      })
                    }
                  />
                </td>
                {(['isRenewal', 'confirmed'] as const).map((flag) => (
                  <td key={flag} className="py-2 pr-4">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label={`${value} ${flag === 'confirmed' ? 'is confirmed' : 'is a renewal'}`}
                      checked={meaning[flag]}
                      onChange={(event) => change(value, { [flag]: event.target.checked })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
