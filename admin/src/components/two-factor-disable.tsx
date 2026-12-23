'use client';

import { api } from '@crm/contracts';
import { useAction } from '@/lib/api';
import { Button } from './ui/button';
import { ErrorNotice } from './ui/feedback';
import { TextField } from './ui/field';

/** Turns off the user's own two-factor sign-in, after the password and a current code. */
export function TwoFactorDisable({ onDone }: { onDone: () => void }) {
  const disable = useAction(api.auth.disableTwoFactor, [], onDone);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        disable.mutate({
          request: {
            body: { password: String(form.get('password')), code: String(form.get('code')) },
          },
        });
      }}
    >
      <p>
        Without two-factor, your password alone signs you in. Your recovery codes stop working, and
        your other sessions are signed out.
      </p>
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <TextField
        label="Code from your app or a recovery code"
        name="code"
        autoComplete="one-time-code"
        required
      />
      <ErrorNotice error={disable.error} />
      <Button type="submit" variant="danger" pending={disable.isPending}>
        Turn off two-factor
      </Button>
    </form>
  );
}
