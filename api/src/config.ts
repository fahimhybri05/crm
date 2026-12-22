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

const environmentSchema = z.object({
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
  ADMIN_ORIGIN: z
    .string()
    .transform((value) => value.split(',').map((item) => item.trim()))
    .pipe(z.array(z.url()).min(1))
    .transform((urls) => [...new Set(urls.map((url) => new URL(url).origin))]),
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
});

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
