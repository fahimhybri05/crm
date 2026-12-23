'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChangePasswordForm } from '@/components/change-password-form';
import { Page, Panel } from '@/components/page';
import { TwoFactorDisable } from '@/components/two-factor-disable';
import { TwoFactorSetup } from '@/components/two-factor-setup';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useSession } from '@/lib/session';
import { NotificationSettings } from './notification-settings';

export function AccountPage() {
  const router = useRouter();
  const { user, twoFactorEnabled, twoFactorRequired } = useSession();
  const [isSettingUp, setSettingUp] = useState(false);
  const [isTurningOff, setTurningOff] = useState(false);
  const [changes, setChanges] = useState(0);
  return (
    <Page title="Your account" about={`${user.displayName}, ${user.email}`}>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Password">
          <ChangePasswordForm
            key={changes}
            onDone={() => {
              setChanges(changes + 1);
              toast.success('Password changed. Other sessions are signed out.');
            }}
          />
        </Panel>
        <Panel title="Two-factor sign-in">
          {twoFactorEnabled ? (
            <div className="grid justify-items-start gap-3">
              <p>
                On. If you lose your phone and your recovery codes, ask a Super Admin to reset your
                access.
              </p>
              {twoFactorRequired ? (
                <p className="text-sm text-muted">Your role requires it, so it stays on.</p>
              ) : (
                <Button onClick={() => setTurningOff(true)}>Turn off two-factor</Button>
              )}
            </div>
          ) : (
            <div className="grid justify-items-start gap-3">
              <p>
                Off. A code from your phone protects the account if someone learns your password.
              </p>
              <Button variant="primary" onClick={() => setSettingUp(true)}>
                Turn on two-factor
              </Button>
            </div>
          )}
        </Panel>
        <NotificationSettings />
      </div>
      <Dialog title="Turn on two-factor" open={isSettingUp} onClose={() => setSettingUp(false)}>
        <TwoFactorSetup
          onDone={() => {
            setSettingUp(false);
            router.refresh();
          }}
        />
      </Dialog>
      <Dialog title="Turn off two-factor" open={isTurningOff} onClose={() => setTurningOff(false)}>
        <TwoFactorDisable
          onDone={() => {
            setTurningOff(false);
            toast.success('Two-factor is off. Other sessions are signed out.');
            router.refresh();
          }}
        />
      </Dialog>
    </Page>
  );
}
