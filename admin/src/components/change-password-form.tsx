'use client';

import { api } from '@crm/contracts';
import { useState } from 'react';
import { useAction } from '@/lib/api';
import { Button } from './ui/button';
import { ErrorNotice } from './ui/feedback';
import { TextField } from './ui/field';

export function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const change = useAction(api.auth.changePassword, [], onDone);
  const [mismatch, setMismatch] = useState(false);
  return (
    <form
      className="grid max-w-sm gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const newPassword = String(form.get('new'));
        const differs = newPassword !== form.get('repeat');
        setMismatch(differs);
        if (differs) return;
        change.mutate({
          request: { body: { currentPassword: String(form.get('current')), newPassword } },
        });
      }}
    >
      <TextField
        label="Current password"
        name="current"
        type="password"
        autoComplete="current-password"
        required
      />
      <TextField
        label="New password"
        name="new"
        type="password"
        autoComplete="new-password"
        minLength={12}
        hint="At least 12 characters. A short sentence works well."
        required
      />
      <TextField
        label="Repeat new password"
        name="repeat"
        type="password"
        autoComplete="new-password"
        error={mismatch ? 'The two new passwords are different.' : undefined}
        required
      />
      <ErrorNotice error={change.error} />
      <Button
        type="submit"
        variant="primary"
        pending={change.isPending}
        className="justify-self-start"
      >
        Change password
      </Button>
    </form>
  );
}
