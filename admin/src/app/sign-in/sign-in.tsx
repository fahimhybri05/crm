'use client';

import { api } from '@crm/contracts';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ChangePasswordForm } from '@/components/change-password-form';
import { TwoFactorSetup } from '@/components/two-factor-setup';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { callApi, useAction } from '@/lib/api';
import type { Session } from '@/lib/session';

type Step = 'credentials' | NonNullable<Session['next']>;

const TITLES: Readonly<Record<Step, [title: string, about: string]>> = {
  credentials: ['Sign in', 'Use the email and password for your CRM account.'],
  two_factor: ['Enter your code', 'Open your authenticator app, or use a recovery code.'],
  change_password: ['Choose your password', 'The temporary password works only once.'],
  set_up_two_factor: ['Protect your account', 'Your role needs a code from your phone to sign in.'],
};

export function SignIn({ initialStep }: { initialStep: Step }) {
  const router = useRouter();
  const [step, setStep] = useState(initialStep);
  const proceed = (session: Session) => {
    if (session.next) {
      setStep(session.next);
      return;
    }
    router.replace('/');
    router.refresh();
  };
  const reread = async () => {
    proceed(await callApi(api.auth.me));
  };
  const [title, about] = TITLES[step];
  const forms: Readonly<Record<Step, ReactNode>> = {
    credentials: <Credentials onDone={proceed} />,
    two_factor: <Code onDone={proceed} />,
    change_password: <ChangePasswordForm onDone={() => void reread()} />,
    set_up_two_factor: <TwoFactorSetup onDone={() => void reread()} />,
  };
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="glass-elevated grid w-full max-w-md gap-6 rounded-[28px] border p-7 sm:p-8">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="size-2.5 rounded-full bg-mac-close/90 shadow-2xs" />
          <span className="size-2.5 rounded-full bg-mac-min/90 shadow-2xs" />
          <span className="size-2.5 rounded-full bg-mac-max/90 shadow-2xs" />
        </div>
        <Wires />
        <div className="grid gap-1">
          <h1>{title}</h1>
          <p className="text-muted">{about}</p>
        </div>
        {forms[step]}
      </div>
    </main>
  );
}

/** The product's mark: the service line runs through, the commission line has a gap to close. */
function Wires() {
  return (
    <div className="grid gap-2" aria-hidden>
      <div className="h-1.5 rounded-full bg-service" />
      <div className="flex gap-6">
        <div className="h-1.5 flex-[3] rounded-full bg-commission" />
        <div className="h-1.5 flex-1 rounded-full bg-commission" />
      </div>
    </div>
  );
}

function Credentials({ onDone }: { onDone: (session: Session) => void }) {
  const signIn = useAction(api.auth.signIn, [], onDone);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        signIn.mutate({
          request: {
            body: { email: String(form.get('email')), password: String(form.get('password')) },
          },
        });
      }}
    >
      <TextField label="Email" name="email" type="email" autoComplete="username" required />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <ErrorNotice error={signIn.error} />
      <Button type="submit" variant="primary" pending={signIn.isPending}>
        Sign in
      </Button>
      <p className="text-sm text-muted">
        Forgot your password? Ask a Super Admin to reset your access.
      </p>
    </form>
  );
}

function Code({ onDone }: { onDone: (session: Session) => void }) {
  const verify = useAction(api.auth.verifyTwoFactor, [], onDone);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const code = String(new FormData(event.currentTarget).get('code'));
        verify.mutate({ request: { body: { code } } });
      }}
    >
      <TextField label="Code" name="code" autoComplete="one-time-code" autoFocus required />
      <ErrorNotice error={verify.error} />
      <Button type="submit" variant="primary" pending={verify.isPending}>
        Continue
      </Button>
    </form>
  );
}
