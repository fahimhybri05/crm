'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { NotificationKind } from '@crm/domain';
import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { toast } from 'sonner';
import { Panel } from '@/components/page';
import { ErrorNotice, Loading, Notice } from '@/components/ui/feedback';
import { CheckField } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';

type Preferences = ResponseOf<typeof api.notifications.get>;

/** What each email is called and when it is sent, for users and for Business rules. */
export const NOTIFICATION_LABELS: Record<NotificationKind, { label: string; about: string }> = {
  install_digest: {
    label: 'Installs tomorrow',
    about: 'Once a day: the orders you can see that install tomorrow.',
  },
  status_changed: {
    label: 'Order status changes',
    about: 'When someone else changes the status of an order you sold or are assigned to.',
  },
  payout_paid: {
    label: 'Payout paid',
    about: 'When your monthly payout is marked paid.',
  },
  lead_assigned: {
    label: 'Lead assigned to you',
    about: 'When someone else gives you a lead.',
  },
  lead_created: {
    label: 'New leads',
    about: 'When a lead arrives, unless Website settings name other people to tell.',
  },
  applicant_created: {
    label: 'New agent applications',
    about: 'When someone applies to become an agent through the website.',
  },
};

/** The user's own email choices. Each one saves as soon as it is ticked or cleared. */
export function NotificationSettings() {
  const queries = useQueryClient();
  const query = useApi(api.notifications.get);
  // The answer is the whole list of choices, so it replaces the cached one: nothing else in
  // the session depends on these choices, and nothing else is fetched again.
  const save = useAction(api.notifications.save, [], (result) => {
    queries.setQueryData([api.notifications.get.tag, api.notifications.get.path, {}], result);
    toast.success('Email choice saved');
  });
  const last = useRef<{ kind: NotificationKind; email: boolean } | null>(null);
  const send = (item: { kind: NotificationKind; email: boolean }) => {
    last.current = item;
    save.mutate({ request: { body: { items: [item] } } });
  };
  return (
    <Panel
      title="Email notifications"
      description="Emails say what happened and link here. They never hold a customer's name or contact details."
    >
      <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      {query.data ? (
        <Choices
          preferences={query.data}
          pending={save.isPending}
          onChange={(kind, email) => send({ kind, email })}
        />
      ) : (
        !query.error && <Loading label="Reading your choices" />
      )}
      <ErrorNotice
        error={save.error}
        onRetry={() => {
          if (last.current) send(last.current);
        }}
      />
    </Panel>
  );
}

function Choices({
  preferences,
  pending,
  onChange,
}: {
  preferences: Preferences;
  pending: boolean;
  onChange: (kind: NotificationKind, email: boolean) => void;
}) {
  return (
    <div className="grid gap-3">
      {!preferences.emailConfigured && (
        <Notice>
          <p>
            No mail server is set up yet, so no email is sent. Your choices are kept for when it is.
          </p>
        </Notice>
      )}
      {preferences.items.length === 0 ? (
        <p className="text-muted">No emails apply to your account.</p>
      ) : (
        preferences.items.map((item) => (
          <CheckField
            key={item.kind}
            label={
              <>
                <span className="font-semibold">{NOTIFICATION_LABELS[item.kind].label}</span>
                <span className="block text-sm text-muted">
                  {NOTIFICATION_LABELS[item.kind].about}
                </span>
              </>
            }
            checked={item.email}
            disabled={pending}
            onChange={(event) => onChange(item.kind, event.target.checked)}
          />
        ))
      )}
    </div>
  );
}
