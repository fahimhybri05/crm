'use client';

import { api } from '@crm/contracts';
import { useQuery } from '@tanstack/react-query';
import { toDataURL } from 'qrcode';
import { useState } from 'react';
import { callApi, useAction } from '@/lib/api';
import { Button } from './ui/button';
import { ErrorNotice, Loading, Notice } from './ui/feedback';
import { TextField } from './ui/field';

export function TwoFactorSetup({ onDone }: { onDone: () => void }) {
  const [codes, setCodes] = useState<string[]>();
  const setup = useQuery({
    queryKey: ['two-factor-setup'],
    queryFn: async () => {
      const { secret, uri } = await callApi(api.auth.startTwoFactor);
      return { secret, image: await toDataURL(uri, { width: 200, margin: 2 }) };
    },
    // Every call replaces the secret, so it must run once while this form is open.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const confirm = useAction(api.auth.confirmTwoFactor, [], ({ recoveryCodes }) => {
    setCodes(recoveryCodes);
  });

  if (codes) {
    return (
      <div className="grid gap-4">
        <Notice>
          Save these recovery codes now. Each one signs you in once if you lose your phone. They are
          not shown again.
        </Notice>
        <ul className="grid grid-cols-2 gap-2 rounded-md border bg-surface p-4 text-center font-semibold">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button variant="primary" onClick={onDone}>
          I saved the codes
        </Button>
      </div>
    );
  }
  if (setup.isPending) return <Loading />;
  if (setup.error) {
    return <ErrorNotice error={setup.error} onRetry={() => void setup.refetch()} />;
  }
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const code = String(new FormData(event.currentTarget).get('code'));
        confirm.mutate({ request: { body: { code } } });
      }}
    >
      <p>Scan this with an authenticator app, then enter the code that it shows.</p>
      {/* A data URL made in the browser, so there is nothing for next/image to optimize. */}
      <img src={setup.data.image} alt="QR code" width={200} height={200} className="rounded-md" />
      <details className="text-sm text-muted">
        <summary>Enter a key by hand instead</summary>
        <code className="break-all">{setup.data.secret}</code>
      </details>
      <TextField
        label="6-digit code"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
      />
      <ErrorNotice error={confirm.error} />
      <Button type="submit" variant="primary" pending={confirm.isPending}>
        Turn on two-factor
      </Button>
    </form>
  );
}
