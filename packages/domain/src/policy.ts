import { z } from 'zod';
import { COMMISSION_STATUSES } from './lifecycle.js';

const legacyPayoutSchema = z.strictObject({
  commission: z.enum(COMMISSION_STATUSES),
  isRenewal: z.boolean().default(false),
  /** False while the business meaning is a guess. Unconfirmed rows block a production import. */
  confirmed: z.boolean(),
});

/**
 * Business decisions that may change. Each saved policy is an immutable version with an effective
 * date, so changing an answer never rewrites how earlier orders were handled.
 */
export const businessPolicySchema = z.strictObject({
  agentCredit: z.enum(['admin_decides', 'folder', 'portal_login']),
  bookingContact: z.enum(['phone_and_email', 'phone', 'either', 'none']),
  sameAccountOrders: z.enum(['linked_only', 'warn', 'block']),
  businessNumberMeaning: z.enum(['unconfirmed', 'order_number', 'account_number']),
  cancelledMissingCommission: z.enum(['void', 'missing']),
  missingAfterDays: z.int().positive(),
  stalledInstallAfterDays: z.int().positive(),
  legacyPayoutMap: z.record(z.string(), legacyPayoutSchema),
  /** Agent pay. Earned on install; versions saved before this setting get the default. */
  agentCommission: z
    .strictObject({
      /** What happens to an agent's earned amount when the provider claws an order back. */
      clawback: z.enum(['deduct', 'keep']),
    })
    .default({ clawback: 'deduct' }),
  /** Days from sale to the default install date, per order type (spec §5.5). */
  installOffsetDays: z
    .strictObject({
      residential: z.int().min(0).max(365),
      business: z.int().min(0).max(365),
      mobile: z.int().min(0).max(365),
      '5g': z.int().min(0).max(365),
    })
    .default({ residential: 3, business: 7, mobile: 0, '5g': 0 }),
});

export type BusinessPolicy = z.infer<typeof businessPolicySchema>;

/** Owner's answers as of 2026-12-15. Used to seed version 1; later versions live in the database. */
export const INITIAL_POLICY: BusinessPolicy = {
  agentCredit: 'admin_decides',
  bookingContact: 'phone_and_email',
  sameAccountOrders: 'linked_only',
  businessNumberMeaning: 'unconfirmed',
  cancelledMissingCommission: 'void',
  missingAfterDays: 30,
  stalledInstallAfterDays: 21,
  legacyPayoutMap: {
    PAID: { commission: 'paid', isRenewal: false, confirmed: true },
    MISSING: { commission: 'missing', isRenewal: false, confirmed: true },
    'MISSING, PAY2': { commission: 'missing', isRenewal: false, confirmed: false },
    CANCELLED: { commission: 'void', isRenewal: false, confirmed: true },
    'CANCELLED, MISSING': { commission: 'missing', isRenewal: false, confirmed: true },
    CLAWBACK: { commission: 'clawed_back', isRenewal: false, confirmed: true },
    'CANCELLED, CLAWBACK': { commission: 'clawed_back', isRenewal: false, confirmed: true },
    'CLAWBACK, MISSING': { commission: 'clawed_back', isRenewal: false, confirmed: true },
    PENDING: { commission: 'expected', isRenewal: false, confirmed: true },
    RENEW: { commission: 'not_due', isRenewal: true, confirmed: false },
  },
  agentCommission: { clawback: 'deduct' },
  installOffsetDays: { residential: 3, business: 7, mobile: 0, '5g': 0 },
};
