import { z } from 'zod';
import { COMMISSION_STATUSES } from './lifecycle.js';
import { NOTIFICATION_KINDS } from './notifications.js';
import { LOOKUP_LOG_MIN_DAYS, RETENTION_DEFAULTS } from './retention.js';

/** Every email starts on; the owner may change this per kind in Business rules. */
const EMAIL_DEFAULTS: Readonly<Record<(typeof NOTIFICATION_KINDS)[number], boolean>> = {
  install_digest: true,
  status_changed: true,
  payout_paid: true,
  lead_assigned: true,
  lead_created: true,
  applicant_created: true,
};

/**
 * Words that explain a $0 statement line. Provisional until a real statement shows the provider's
 * wording (IMPLEMENTATION_PLAN §6, question 4); the owner edits them in Business rules.
 */
export const RECONCILIATION_DEFAULTS = {
  cancelKeywords: ['cancel', 'cxl'],
  clawbackKeywords: ['disconnect', 'chargeback', 'charge back', 'clawback', 'claw back'],
  varianceToleranceCents: 500,
};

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
const STATUS_LOOKUP_DEFAULTS = {
  failuresPerAccount: 5,
  failuresPerClient: 20,
  windowMinutes: 60,
  maxOrders: 5,
};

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
  /** The commission engine (spec §7, ADR 0008). */
  commission: z
    .strictObject({
      /**
       * Installs from this date get commission lines by themselves. Older installs get them only
       * when the month is recalculated. Null: the engine has not started.
       */
      startsOn: z.iso.date().nullable(),
      /** What the dealer tier counts in the install month: installed orders or product lines. */
      tierCountUnit: z.enum(['orders', 'lines']),
      /** The smallest install count of each tier, from tier 1: [0, 200, 250] (spec §7.3). */
      tierMinimums: z
        .array(z.int().min(0))
        .min(1)
        .max(10)
        .refine((list) => list[0] === 0, 'Tier 1 starts at 0 installs')
        .refine(
          (list) => list.every((value, index) => index === 0 || value > (list[index - 1] ?? 0)),
          'Each tier starts above the one before',
        ),
      /**
       * Bonus multipliers the CRM suggests when the team reaches an install count in a month
       * (spec §7.4). A suggestion is applied only when the Super Admin confirms it.
       */
      multiplierSuggestions: z
        .array(
          z.strictObject({
            fromInstalls: z.int().min(1).max(100_000),
            basisPoints: z.int().min(1).max(100_000),
            sourceCode: z.string().trim().min(1).max(50).nullable(),
          }),
        )
        .max(20)
        .refine(
          (list) =>
            new Set(list.map((rule) => `${rule.sourceCode ?? ''}|${rule.fromInstalls}`)).size ===
            list.length,
          'Each install count is listed once per source',
        )
        .default([]),
      /**
       * Amounts typed on an order line, for products without a fixed value such as mobile plans
       * (spec §17 G10). Provisional until the owner confirms: G10 says "amount entered per order
       * line", and §7.4 applies multipliers to every agent payout line.
       */
      manualAmounts: z
        .strictObject({
          /** line: the amount is for the whole line. unit: it is multiplied by the quantity. */
          per: z.enum(['line', 'unit']),
          /** Whether the month's multiplier applies to the agent's typed amount. */
          agentMultiplier: z.boolean(),
        })
        .default({ per: 'line', agentMultiplier: true }),
    })
    .default({
      startsOn: null,
      tierCountUnit: 'orders',
      tierMinimums: [0, 200, 250],
      multiplierSuggestions: [],
      manualAmounts: { per: 'line', agentMultiplier: true },
    }),
  /** Website and inbox leads (spec §9). */
  leads: z
    .strictObject({
      /** A lead with the phone or email of a lead from the last N days is flagged as a duplicate. */
      duplicateWindowDays: z.int().min(0).max(365),
    })
    .default({ duplicateWindowDays: 30 }),
  /** The website's order status page (spec Phase 3): how much guessing it allows. */
  statusLookup: z
    .strictObject({
      /** Failed lookups for one account number, from any address, before it is locked. */
      failuresPerAccount: z.int().min(1).max(100),
      /** Failed lookups from one address before it is locked. */
      failuresPerClient: z.int().min(1).max(1000),
      /** How long failures count, and so how long a lock lasts at most. */
      windowMinutes: z.int().min(5).max(1440),
      /** The most orders one lookup shows, newest sale first. */
      maxOrders: z.int().min(1).max(20),
    })
    .default(STATUS_LOOKUP_DEFAULTS),
  /** How long personal data is kept, and whether the scheduled purge runs (spec G14, ADR 0013). */
  retention: z
    .strictObject({
      enabled: z.boolean(),
      customerMonths: z.int().min(12).max(240),
      leadMonths: z.int().min(1).max(240),
      applicantMonths: z.int().min(1).max(240),
      agreementMonths: z.int().min(1).max(240),
      importMonths: z.int().min(12).max(240),
      // Versions saved before 0.28.0 have no statement period.
      statementMonths: z.int().min(12).max(240).default(RETENTION_DEFAULTS.statementMonths),
      lookupLogDays: z.int().min(LOOKUP_LOG_MIN_DAYS).max(365),
    })
    .default(RETENTION_DEFAULTS),
  /** Reading the provider's commission statement (spec §8, ADR 0015). */
  reconciliation: z
    .strictObject({
      /** A $0 line whose memo holds one of these (case ignored) was cancelled by the provider. */
      cancelKeywords: z.array(z.string().trim().min(3).max(50)).max(30),
      /** A $0 line whose memo holds one of these takes the commission back. Read first. */
      clawbackKeywords: z.array(z.string().trim().min(3).max(50)).max(30),
      /** A paid amount this far from the expected dealer commission, or further, is flagged. */
      varianceToleranceCents: z.int().min(0).max(1_000_000),
    })
    .default(RECONCILIATION_DEFAULTS),
  /** Emails the CRM sends (spec §15, Phase 2). */
  notifications: z
    .strictObject({
      /**
       * The hour, in business time, from which the install-tomorrow digest goes out. The digest
       * is sent once a day, at the first worker pass after this hour.
       */
      installDigestHour: z.int().min(0).max(23),
      /**
       * Whether each email is on for a user who has not chosen. A user's own choice on Your
       * account always wins.
       */
      emailDefaults: z
        .strictObject(
          // Each kind falls back to its default, so a version saved before a kind existed
          // still reads.
          Object.fromEntries(
            NOTIFICATION_KINDS.map((kind) => [kind, z.boolean().default(EMAIL_DEFAULTS[kind])]),
          ) as Record<(typeof NOTIFICATION_KINDS)[number], z.ZodDefault<z.ZodBoolean>>,
        )
        .default(EMAIL_DEFAULTS),
    })
    .default({ installDigestHour: 17, emailDefaults: EMAIL_DEFAULTS }),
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
  commission: {
    startsOn: null,
    tierCountUnit: 'orders',
    tierMinimums: [0, 200, 250],
    multiplierSuggestions: [],
    manualAmounts: { per: 'line', agentMultiplier: true },
  },
  leads: { duplicateWindowDays: 30 },
  statusLookup: STATUS_LOOKUP_DEFAULTS,
  retention: RETENTION_DEFAULTS,
  reconciliation: RECONCILIATION_DEFAULTS,
  notifications: { installDigestHour: 17, emailDefaults: EMAIL_DEFAULTS },
};
