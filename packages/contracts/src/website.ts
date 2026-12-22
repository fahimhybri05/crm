import { PROVINCES } from '@crm/domain';
import { z } from 'zod';
import { cents, dateOnly, id, idParams, text, version } from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'website';

export const PLAN_CATEGORIES = [
  'internet',
  'tv',
  'bundle',
  'business_internet',
  'home_internet_5g',
  'mobile',
  'home_phone',
] as const;
export const planCategory = z.enum(PLAN_CATEGORIES);

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null);
export const webUrl = z
  .url({ protocol: /^https?$/ })
  .max(500)
  .describe('http or https address');
const hexColour = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .describe('#RRGGBB');

/** A choice in the lead form's "Service interested in" list. */
export const serviceOption = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{1,50}$/),
  label: text(100),
});

/**
 * Everything on the website that is not a page or a plan (spec §4.3, §4.4). Each save is a new
 * version; fields left out get their default.
 */
export const siteSettings = z.object({
  dealerLabel: text(100)
    .default('Rogers Authorized Dealer')
    .describe('Shown on every page. Text only: the provider logo is not used'),
  brandName: optionalText(100).describe('The name the website shows, such as in the header'),
  tagline: optionalText(200).describe('A short line under the name, in the footer'),
  legalName: optionalText(200),
  phone: optionalText(50),
  email: z.email().max(254).nullable().default(null),
  address: optionalText(500),
  hours: optionalText(1000),
  serviceProvinces: z
    .array(z.enum(PROVINCES))
    .max(13)
    .default([])
    .describe(
      'Where the dealer sells. The address step says so for other provinces. Empty: everywhere',
    ),
  socialLinks: z
    .array(z.object({ label: text(50), url: webUrl }))
    .max(10)
    .default([]),
  logoUrl: webUrl.nullable().default(null),
  faviconUrl: webUrl.nullable().default(null),
  colours: z
    .object({ primary: hexColour, accent: hexColour })
    .default({ primary: '#0b4f6c', accent: '#f2a541' }),
  footerText: optionalText(2000),
  disclaimer: optionalText(4000),
  leadForm: z
    .object({
      emailRequired: z.boolean().default(false),
      services: z
        .array(serviceOption)
        .max(30)
        .refine(
          (list) => new Set(list.map((item) => item.code)).size === list.length,
          'Each service code is listed once',
        )
        .default([
          { code: 'internet', label: 'Internet' },
          { code: 'tv', label: 'TV' },
          { code: 'bundle', label: 'Internet and TV' },
          { code: 'home_internet_5g', label: '5G Home Internet' },
          { code: 'business_internet', label: 'Business Internet' },
          { code: 'mobile', label: 'Mobile' },
        ]),
      consentText: text(2000).default(
        'I agree to be contacted by phone, text or email about Rogers services. I can withdraw this consent at any time.',
      ),
      successMessage: text(500).default('Thank you. We will call you within one business day.'),
      notifyEmails: z
        .array(z.email().max(254))
        .max(10)
        .default([])
        .describe(
          'Who gets the new-lead email. Empty: every active user who can manage users (the owner)',
        ),
    })
    .prefault({}),
  turnstileSiteKey: optionalText(100).describe(
    'Cloudflare Turnstile site key. The form uses Turnstile only when the server also has TURNSTILE_SECRET',
  ),
  statusLookup: z
    .object({
      enabled: z
        .boolean()
        .default(false)
        .describe('Shows the order status page, where customers look up an order'),
      intro: optionalText(1000).describe('A line above the form'),
    })
    .prefault({}),
  recruitment: z
    .object({
      enabled: z.boolean().default(false).describe('Shows the "Become an agent" page and its form'),
      intro: optionalText(4000).describe('Text above the form: what the work is and who it suits'),
      consentText: text(2000).default(
        'I agree to be contacted by phone, text or email about selling as an agent. I can withdraw this consent at any time.',
      ),
      successMessage: text(500).default(
        'Thank you for applying. We will contact you within a few business days.',
      ),
    })
    .prefault({}),
});
export type SiteSettings = z.output<typeof siteSettings>;
export const DEFAULT_SITE_SETTINGS: SiteSettings = siteSettings.parse({});

const features = z.array(text(200)).max(20);

const planFields = z.object({
  category: planCategory,
  name: text(100),
  label: optionalText(100),
  monthlyPriceCents: z.int().min(0).max(100_000_000),
  promoPriceCents: z.int().min(0).max(100_000_000).nullable().default(null),
  promoEndsOn: dateOnly.nullable().default(null).describe('Last day the promo price shows'),
  features: features.default([]),
  badge: optionalText(50),
  sortOrder: z.int().min(0).max(10_000).optional(),
  active: z.boolean().default(true),
  validUntil: dateOnly.nullable().default(null).describe('The plan is hidden after this day'),
  productId: id.nullable().default(null).describe('Optional link to an order product'),
});

/**
 * The fields a PATCH may change. No defaults here: a field left out keeps its stored value,
 * where planFields' defaults would reset it.
 */
const planPatch = z
  .object({
    category: planCategory,
    name: text(100),
    label: z
      .string()
      .trim()
      .max(100)
      .transform((value) => (value === '' ? null : value))
      .nullable(),
    monthlyPriceCents: z.int().min(0).max(100_000_000),
    promoPriceCents: z.int().min(0).max(100_000_000).nullable(),
    promoEndsOn: dateOnly.nullable(),
    features,
    badge: z
      .string()
      .trim()
      .max(50)
      .transform((value) => (value === '' ? null : value))
      .nullable(),
    sortOrder: z.int().min(0).max(10_000),
    active: z.boolean(),
    validUntil: dateOnly.nullable(),
    productId: id.nullable(),
  })
  .partial();

const pricingPlan = z.object({
  id,
  version,
  category: planCategory,
  name: z.string(),
  label: z.string().nullable(),
  currency: z.string(),
  monthlyPriceCents: cents,
  promoPriceCents: cents.nullable(),
  promoEndsOn: dateOnly.nullable(),
  features: z.array(z.string()),
  badge: z.string().nullable(),
  sortOrder: z.int(),
  active: z.boolean(),
  validUntil: dateOnly.nullable(),
  productId: id.nullable(),
  shown: z.boolean().describe('Active and not past validUntil today: the website lists it'),
  updatedAt: z.iso.datetime(),
});

/** A published page, for the website's menu and sitemap. */
const publicPageLink = z.object({
  slug: z.string(),
  title: z.string(),
  navLabel: z.string().nullable(),
  navOrder: z.int(),
  updatedAt: z.iso.datetime(),
});

/** A plan as the website shows it: the promo price only while the promo runs. */
const publicPlan = z.object({
  id,
  category: planCategory,
  name: z.string(),
  label: z.string().nullable(),
  currency: z.string(),
  monthlyPriceCents: cents,
  promoPriceCents: cents.nullable(),
  promoEndsOn: dateOnly.nullable(),
  features: z.array(z.string()),
  badge: z.string().nullable(),
});

const promoCheck = <T extends { promoPriceCents?: number | null; monthlyPriceCents?: number }>(
  plan: T,
  context: z.core.$RefinementCtx<T>,
) => {
  if (
    plan.promoPriceCents != null &&
    plan.monthlyPriceCents !== undefined &&
    plan.promoPriceCents >= plan.monthlyPriceCents
  ) {
    context.addIssue({
      code: 'custom',
      path: ['promoPriceCents'],
      message: 'A promo price is below the monthly price',
    });
  }
};

export const pricingPlans = {
  list: endpoint({
    method: 'GET',
    path: '/pricing-plans',
    tag,
    summary: 'List the website pricing plans',
    notes: ['Sorted by category, then sortOrder. Inactive and expired plans are listed too.'],
    permission: 'cms.manage',
    response: z.object({ items: z.array(pricingPlan) }),
  }),
  create: endpoint({
    method: 'POST',
    path: '/pricing-plans',
    tag,
    summary: 'Add a pricing plan',
    permission: 'cms.manage',
    body: planFields.superRefine(promoCheck),
    status: 201,
    response: pricingPlan,
    errors: ['invalid_reference'],
    example: {
      body: {
        category: 'internet',
        name: 'Internet 1.5 Gbps',
        label: '1.5 Gbps',
        monthlyPriceCents: 9500,
        promoPriceCents: 7000,
        promoEndsOn: '2027-01-31',
        features: ['Unlimited usage', 'Wi-Fi 7 gateway'],
        badge: 'Most popular',
      },
    },
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/pricing-plans/:id',
    tag,
    summary: 'Change a pricing plan',
    notes: [
      'Plans are never deleted: set "active": false to take one off the website.',
      'A promo price must stay below the monthly price; send both when changing either.',
    ],
    permission: 'cms.manage',
    params: idParams,
    ifMatch: true,
    body: planPatch.superRefine(promoCheck),
    response: pricingPlan,
    errors: ['not_found', 'invalid_reference'],
    example: { body: { promoPriceCents: null, promoEndsOn: null } },
  }),
};

const settingsResponse = z.object({
  version: z.int().describe('0 until the settings are first saved. Send it in If-Match'),
  settings: siteSettings,
  updatedAt: z.iso.datetime().nullable(),
});

export const siteSettingsApi = {
  get: endpoint({
    method: 'GET',
    path: '/site-settings',
    tag,
    summary: 'Read the website settings',
    permission: 'cms.manage',
    response: settingsResponse,
  }),
  save: endpoint({
    method: 'PUT',
    path: '/site-settings',
    tag,
    summary: 'Save the website settings as a new version',
    notes: [
      'Send every field: the body replaces the settings. Fields left out get their default.',
      'If-Match holds the version that was read; 0 before the first save.',
    ],
    permission: 'cms.manage',
    ifMatch: true,
    body: siteSettings,
    response: settingsResponse,
    errors: ['version_conflict'],
  }),
};

/** The lead form, as the website sends it. */
export const publicLeadBody = z.object({
  name: text(191),
  phone: text(50),
  email: z.email().max(191).nullish(),
  address: z.string().trim().max(500).nullish(),
  postalCode: text(10),
  serviceInterest: z.string().trim().max(50).nullish().describe('A code from leadForm.services'),
  message: z.string().trim().max(5000).nullish(),
  consent: z.literal(true, { error: 'Agree to be contacted to send the form' }),
  sourcePage: z.string().trim().max(2000).nullish().describe('The page URL the form was on'),
  referrer: z.string().trim().max(2000).nullish(),
  utm: z
    .object({
      source: z.string().trim().max(191).nullish(),
      medium: z.string().trim().max(191).nullish(),
      campaign: z.string().trim().max(191).nullish(),
      term: z.string().trim().max(191).nullish(),
      content: z.string().trim().max(191).nullish(),
    })
    .nullish(),
  website: z
    .string()
    .max(500)
    .nullish()
    .describe('Honeypot: a hidden field that people leave empty'),
  formToken: z
    .string()
    .max(200)
    .describe('From GET /public/form-token, fetched when the form is shown'),
  turnstileToken: z.string().max(4096).nullish(),
});

export const publicSite = {
  site: endpoint({
    method: 'GET',
    path: '/public/site',
    tag,
    summary: 'Website settings and the plans to show',
    notes: [
      'No sign-in. Lists active plans that are not past validUntil, in business time.',
      'A promo price is left out (null) once its promoEndsOn has passed.',
      'turnstileSiteKey is null unless the server can check Turnstile answers.',
    ],
    access: 'public',
    response: z.object({
      settings: siteSettings.omit({ leadForm: true, turnstileSiteKey: true }).extend({
        leadForm: z.object({
          emailRequired: z.boolean(),
          services: z.array(serviceOption),
          consentText: z.string(),
          successMessage: z.string(),
        }),
        turnstileSiteKey: z.string().nullable(),
      }),
      plans: z.array(publicPlan),
      pages: z.array(publicPageLink).describe('Published pages, in menu order'),
    }),
  }),
  formToken: endpoint({
    method: 'GET',
    path: '/public/form-token',
    tag,
    summary: 'A signed token for the lead form',
    notes: [
      'No sign-in. The website fetches it when it shows the form and sends it back with the form.',
      'It holds the time it was issued, signed by the server, so the form fill time cannot be faked.',
    ],
    access: 'public',
    rateLimit: 30,
    response: z.object({ token: z.string() }),
  }),
  submitLead: endpoint({
    method: 'POST',
    path: '/public/leads',
    tag,
    summary: 'Send the website lead form',
    notes: [
      'No sign-in. Allowed from the addresses in WEBSITE_ORIGIN. Five requests a minute per client address.',
      'A filled honeypot, or a formToken that is not valid, is older than a day or is younger than LEAD_MIN_FILL_SECONDS, is answered like a success and saved nowhere.',
      'When Turnstile is on, turnstileToken is required and checked with Cloudflare.',
      'A lead with the phone or email of a recent lead is kept and flagged as a possible duplicate (Business rules: leads.duplicateWindowDays).',
    ],
    access: 'public',
    rateLimit: 5,
    body: publicLeadBody,
    status: 202,
    response: z.object({ message: z.string().describe('The success message from the settings') }),
    errors: ['captcha_failed'],
    example: {
      body: {
        name: 'Sam Tester',
        phone: '604 555 0100',
        email: 'sam@example.com',
        postalCode: 'V6B 1A1',
        serviceInterest: 'internet',
        consent: true,
        sourcePage: 'https://example.com/internet',
        utm: { source: 'google', medium: 'cpc', campaign: 'winter' },
        formToken: '1798012345678.4f1c0b6a9e2d7c35a1b8',
      },
    },
  }),
};

const outboxMessage = z.object({
  id,
  topic: z.string(),
  status: z.enum(['pending', 'sent', 'skipped', 'failed']),
  attempts: z.int(),
  lastError: z.string().nullable(),
  createdAt: z.iso.datetime(),
  nextAttemptAt: z.iso.datetime(),
});

export const outbox = {
  summary: endpoint({
    method: 'GET',
    path: '/outbox',
    tag: 'outbox',
    summary: 'Messages waiting to be sent, and the ones that failed',
    notes: [
      'Messages such as new-lead emails are sent by the worker after their change is saved. Each is tried five times.',
      'Lists up to 50 failed messages, newest first. Messages hold record ids only, never contact details.',
    ],
    permission: 'users.manage',
    response: z.object({
      pending: z.int(),
      failed: z.int(),
      skipped: z.int().describe('Not sent on purpose, such as email while no mail server is set'),
      failedItems: z.array(outboxMessage),
    }),
  }),
  retry: endpoint({
    method: 'POST',
    path: '/outbox/:id/retry',
    tag: 'outbox',
    summary: 'Try a failed message again',
    notes: ['The message gets five new attempts. Audited.'],
    permission: 'users.manage',
    params: idParams,
    response: outboxMessage,
    errors: ['not_found'],
  }),
};
