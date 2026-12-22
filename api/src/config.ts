import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { databaseProvider } from '@crm/db';
import { z } from 'zod';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');

const isTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

// One address, or several separated by commas.
const originList = z
  .string()
  .transform((value) => value.split(',').map((item) => item.trim()))
  .pipe(z.array(z.url()).min(1))
  .transform((urls) => [...new Set(urls.map((url) => new URL(url).origin))]);

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65_535).default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
    DATABASE_URL: z.string().refine((url) => {
      databaseProvider(url);
      return true;
    }),
    DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(10),
    APP_SECRET: z.string().min(32, 'Use at least 32 random characters'),
    // One address, or several separated by commas, such as the LAN address and http://localhost:3000.
    ADMIN_ORIGIN: originList,
    // The public website, which may send the lead form. Unset: only the admin origins may.
    WEBSITE_ORIGIN: originList.optional(),
    // The website's cache refresh: after a page, plan or setting is saved, the worker posts here
    // with the secret, so the change shows at once. Unset: the website refreshes every minute.
    WEBSITE_REVALIDATE_URL: z.url({ protocol: /^https?$/ }).optional(),
    WEBSITE_REVALIDATE_SECRET: z.string().min(32, 'Use at least 32 random characters').optional(),
    // A lead form sent faster than this is treated as a bot and saved nowhere.
    LEAD_MIN_FILL_SECONDS: z.coerce.number().int().min(0).max(600).default(3),
    // Cloudflare Turnstile. With the secret set, and the site key in Website settings, the form needs it.
    TURNSTILE_SECRET: z.string().min(10).optional(),
    TURNSTILE_VERIFY_URL: z
      .url()
      .default('https://challenges.cloudflare.com/turnstile/v0/siteverify'),
    // Outgoing email. Without SMTP_HOST nothing is emailed; messages are marked skipped.
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
    // true: TLS from the start (port 465). false: STARTTLS, which is required when offered.
    SMTP_SECURE: flag.default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    SMTP_FROM: z.string().min(3).optional(),
    BUSINESS_TIMEZONE: z
      .string()
      .refine(isTimeZone, 'Unknown time zone')
      .default('America/Vancouver'),
    TRUST_PROXY: flag.default(false),
    SECURE_COOKIES: flag.optional(),
    METRICS_TOKEN: z.string().min(16).optional(),
    // Private folder for uploaded agreements. Relative paths start at the repository root.
    FILE_STORAGE_DIR: z.string().default('storage/files'),
    AGREEMENT_MAX_MB: z.coerce.number().int().min(1).max(100).default(20),
    AGREEMENT_BATCH_LIMIT: z.coerce.number().int().min(1).max(500).default(50),
    // Days an unconfirmed upload is kept (spec §6.4). The purge itself is not built yet.
    AGREEMENT_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    PDFTOTEXT_PATH: z.string().default('pdftotext'),
    // OCRmyPDF reads scanned agreements; without it, scans are entered by hand.
    OCRMYPDF_PATH: z.string().default('ocrmypdf'),
  })
  .refine(
    (env) =>
      (env.WEBSITE_REVALIDATE_URL === undefined) === (env.WEBSITE_REVALIDATE_SECRET === undefined),
    {
      message: 'Set both WEBSITE_REVALIDATE_URL and WEBSITE_REVALIDATE_SECRET, or neither',
      path: ['WEBSITE_REVALIDATE_SECRET'],
    },
  );

export interface Config {
  production: boolean;
  host: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  databasePoolSize: number;
  appSecret: string;
  adminOrigins: string[];
  businessTimeZone: string;
  trustProxy: boolean;
  secureCookies: boolean;
  metricsToken: string | null;
  rateLimits: boolean;
  websiteOrigins: string[];
  /** Where the worker asks the website to refresh its cache. Null: it refreshes on a timer. */
  websiteRevalidate: { url: string; secret: string } | null;
  leads: { minFillMs: number; turnstileSecret: string | null; turnstileVerifyUrl: string };
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string | null;
    password: string | null;
    from: string;
  } | null;
  files: {
    storageDir: string;
    agreementMaxBytes: number;
    batchLimit: number;
    retentionDays: number;
    pdftotext: string;
    ocrmypdf: string;
  };
}

export function parseConfig(environment: NodeJS.ProcessEnv): Config {
  // An empty line such as METRICS_TOKEN= means "not set".
  const set = Object.fromEntries(Object.entries(environment).filter(([, value]) => value !== ''));
  const result = environmentSchema.safeParse(set);
  if (!result.success) {
    throw new Error(`The environment is not valid:\n${z.prettifyError(result.error)}`);
  }
  const env = result.data;
  return {
    production: env.NODE_ENV === 'production',
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    databaseUrl: env.DATABASE_URL,
    databasePoolSize: env.DATABASE_POOL_SIZE,
    appSecret: env.APP_SECRET,
    adminOrigins: env.ADMIN_ORIGIN,
    businessTimeZone: env.BUSINESS_TIMEZONE,
    trustProxy: env.TRUST_PROXY,
    secureCookies: env.SECURE_COOKIES ?? env.NODE_ENV === 'production',
    metricsToken: env.METRICS_TOKEN ?? null,
    rateLimits: env.NODE_ENV !== 'test',
    websiteOrigins: env.WEBSITE_ORIGIN ?? [],
    websiteRevalidate:
      env.WEBSITE_REVALIDATE_URL && env.WEBSITE_REVALIDATE_SECRET
        ? { url: env.WEBSITE_REVALIDATE_URL, secret: env.WEBSITE_REVALIDATE_SECRET }
        : null,
    leads: {
      minFillMs: env.LEAD_MIN_FILL_SECONDS * 1000,
      turnstileSecret: env.TURNSTILE_SECRET ?? null,
      turnstileVerifyUrl: env.TURNSTILE_VERIFY_URL,
    },
    smtp: env.SMTP_HOST
      ? {
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          user: env.SMTP_USER ?? null,
          password: env.SMTP_PASSWORD ?? null,
          from: env.SMTP_FROM ?? `CRM <no-reply@${env.SMTP_HOST}>`,
        }
      : null,
    files: {
      storageDir: resolve(ROOT, env.FILE_STORAGE_DIR),
      agreementMaxBytes: env.AGREEMENT_MAX_MB * 1024 * 1024,
      batchLimit: env.AGREEMENT_BATCH_LIMIT,
      retentionDays: env.AGREEMENT_RETENTION_DAYS,
      pdftotext: env.PDFTOTEXT_PATH,
      ocrmypdf: env.OCRMYPDF_PATH,
    },
  };
}

/** Reads .env from the repository root when it exists; real environment variables win. */
export function loadConfig(): Config {
  const file = fileURLToPath(new URL('../../.env', import.meta.url));
  if (existsSync(file)) loadEnvFile(file);
  return parseConfig(process.env);
}
