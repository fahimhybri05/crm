import { describe, expect, it } from 'vitest';
import { installDigestDue, notificationKindsFor, receives } from '../src/notifications.js';
import { businessPolicySchema, INITIAL_POLICY } from '../src/policy.js';
import type { Permission } from '../src/permissions.js';

const access = (
  permissions: Permission[],
  scope: Parameters<typeof notificationKindsFor>[0]['scope'],
  agentId: string | null = null,
) => ({ permissions, scope, agentId });

describe('notificationKindsFor', () => {
  it('offers an agent login its installs, its status changes and its payouts', () => {
    expect(
      notificationKindsFor(
        access(['orders.view', 'commission.view_own'], { kind: 'own', agentId: 'a' }, 'a'),
      ),
    ).toEqual(['install_digest', 'status_changed', 'payout_paid']);
  });

  it('offers no payout email to a login without an agent or without commission', () => {
    expect(
      notificationKindsFor(
        access(['orders.view', 'commission.view_own'], { kind: 'own', agentId: null }),
      ),
    ).not.toContain('payout_paid');
    expect(
      notificationKindsFor(access(['orders.view'], { kind: 'own', agentId: 'a' }, 'a')),
    ).not.toContain('payout_paid');
  });

  it('offers an assigned employee status changes and leads', () => {
    expect(
      notificationKindsFor(
        access(['orders.view', 'leads.view'], { kind: 'assigned', userId: 'u' }),
      ),
    ).toEqual(['install_digest', 'status_changed', 'lead_assigned']);
  });

  it('offers someone who sees every order no status changes, and owners new leads', () => {
    expect(
      notificationKindsFor(access(['orders.view', 'leads.view', 'users.manage'], { kind: 'all' })),
    ).toEqual(['install_digest', 'lead_assigned', 'lead_created']);
  });

  it('offers new agent applications to those who manage applications', () => {
    expect(notificationKindsFor(access(['applicants.manage'], { kind: 'all' }))).toEqual([
      'applicant_created',
    ]);
    expect(notificationKindsFor(access(['applicants.view'], { kind: 'all' }))).toEqual([]);
  });

  it('offers nothing to a user who sees no orders and no leads', () => {
    expect(notificationKindsFor(access([], { kind: 'all' }))).toEqual([]);
  });
});

describe('receives', () => {
  const agent = access(['orders.view'], { kind: 'own', agentId: 'a' }, 'a');
  const allOn = {
    install_digest: true,
    status_changed: true,
    payout_paid: true,
    lead_assigned: true,
    lead_created: true,
    applicant_created: true,
  };

  it('follows the default until the user chooses', () => {
    expect(receives(agent, 'install_digest', new Map(), allOn)).toBe(true);
    expect(receives(agent, 'install_digest', new Map(), { ...allOn, install_digest: false })).toBe(
      false,
    );
    expect(
      receives(agent, 'install_digest', new Map([['install_digest', true]]), {
        ...allOn,
        install_digest: false,
      }),
    ).toBe(true);
    expect(receives(agent, 'install_digest', new Map([['install_digest', false]]), allOn)).toBe(
      false,
    );
  });

  it('never sends a kind the user cannot receive, whatever was stored', () => {
    expect(receives(agent, 'lead_created', new Map([['lead_created', true]]), allOn)).toBe(false);
  });
});

describe('installDigestDue', () => {
  it('is due from the set hour on', () => {
    expect(installDigestDue(16, 17)).toBe(false);
    expect(installDigestDue(17, 17)).toBe(true);
    expect(installDigestDue(23, 17)).toBe(true);
    expect(installDigestDue(0, 0)).toBe(true);
  });
});

describe('email defaults in Business rules', () => {
  it('reads a version saved before the new-application email existed', () => {
    const older: Partial<typeof INITIAL_POLICY.notifications.emailDefaults> = {
      ...INITIAL_POLICY.notifications.emailDefaults,
    };
    delete older.applicant_created;
    const parsed = businessPolicySchema.parse({
      ...INITIAL_POLICY,
      notifications: { ...INITIAL_POLICY.notifications, emailDefaults: older },
    });
    expect(parsed.notifications.emailDefaults.applicant_created).toBe(true);
  });
});
