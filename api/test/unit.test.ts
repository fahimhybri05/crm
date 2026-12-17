import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { allEndpoints } from '@crm/contracts';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, matchTotp, randomCode, totpAt } from '../src/auth/crypto.js';
import { businessToday, maskEmail, maskPhone } from '../src/common/format.js';
import { decodeCursor, encodeCursor } from '../src/common/paging.js';
import { parseConfig } from '../src/config.js';
import { readCsv } from '../src/imports/read-csv.js';

const environment = {
  DATABASE_URL: 'postgresql://localhost/crm',
  APP_SECRET: 'x'.repeat(32),
  ADMIN_ORIGIN: 'https://crm.example.com/',
};

describe('two-factor codes', () => {
  // RFC 6238 appendix B, shortened to six digits.
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [20000000000, '353130'],
  ])('matches the standard at %i seconds', (seconds, code) => {
    expect(totpAt(secret, Math.floor(seconds / 30))).toBe(code);
    expect(matchTotp(secret, code, seconds * 1000)).toBe(Math.floor(seconds / 30));
    expect(matchTotp(secret, code, (seconds + 90) * 1000)).toBeNull();
  });

  it('encrypts secrets and notices changes', () => {
    const stored = encrypt('secret', environment.APP_SECRET);
    expect(decrypt(stored, environment.APP_SECRET)).toBe('secret');
    expect(encrypt('secret', environment.APP_SECRET)).not.toBe(stored);
    expect(() => decrypt(stored, 'y'.repeat(32))).toThrow();
  });

  it('creates codes of the requested length', () => {
    expect(randomCode(16)).toMatch(/^[a-z2-9]{16}$/);
  });
});

describe('configuration', () => {
  it('uses safe defaults', () => {
    expect(parseConfig({ ...environment, NODE_ENV: 'production' })).toMatchObject({
      host: '127.0.0.1',
      secureCookies: true,
      adminOrigins: ['https://crm.example.com'],
      metricsToken: null,
      rateLimits: true,
    });
  });
  it('accepts several admin addresses', () => {
    const config = parseConfig({
      ...environment,
      ADMIN_ORIGIN: 'http://192.168.1.10:3000/, http://localhost:3000,http://localhost:3000',
    });
    expect(config.adminOrigins).toEqual(['http://192.168.1.10:3000', 'http://localhost:3000']);
  });
  it.each([
    { APP_SECRET: 'short' },
    { DATABASE_URL: 'sqlite://file' },
    { BUSINESS_TIMEZONE: 'Mars/Base' },
    { ADMIN_ORIGIN: '' },
    { ADMIN_ORIGIN: 'https://crm.example.com,' },
    { ADMIN_ORIGIN: 'https://crm.example.com, not-a-url' },
  ])('refuses %o', (change) => {
    expect(() => parseConfig({ ...environment, ...change })).toThrow();
  });
});

describe('formatting', () => {
  it('uses the business date, not the UTC date', () => {
    const now = new Date('2026-12-15T04:00:00Z');
    expect(businessToday('America/Vancouver', now)).toBe('2026-12-14');
    expect(businessToday('UTC', now)).toBe('2026-12-15');
  });
  it('hides contact details', () => {
    expect(maskPhone('+16045550123')).toBe('••• ••• 0123');
    expect(maskEmail('jane@example.com')).toBe('j•••@example.com');
  });
  it('refuses a changed cursor', () => {
    const id = '01900000-0000-7000-8000-000000000001';
    expect(decodeCursor(encodeCursor('2026-01-01', id))).toEqual(['2026-01-01', id]);
    expect(() => decodeCursor('nonsense')).toThrow();
  });
});

describe('CSV reading', () => {
  const read = (text: string) => readCsv(Buffer.from(text));
  it('keeps quoted line breaks and ignores the byte order mark', () => {
    expect(read('﻿Name,Notes\n"Doe, Jane","a\nb"\n')).toEqual({
      headers: ['Name', 'Notes'],
      rows: [{ Name: 'Doe, Jane', Notes: 'a\nb' }],
    });
  });
  it('removes sign-in details before anything is stored', () => {
    const { rows } = read('Name,Notes\nJane,password: hunter22\n');
    expect(JSON.stringify(rows)).not.toContain('hunter22');
  });
  it.each(['', 'Name\n', 'Name,Name\na,b\n', 'Name,\na,b\n', 'Name\n"open', 'A,B\n1\n'])(
    'refuses %j',
    (text) => {
      expect(() => read(text)).toThrow();
    },
  );
  it('refuses text that is not UTF-8 and files that are too long', () => {
    expect(() => readCsv(Buffer.from([0x4e, 0x0a, 0xff, 0xfe]))).toThrow();
    expect(() => read(`Name\n${'x\n'.repeat(5001)}`)).toThrow('5000');
  });
});

it('lists permission-protected endpoints only with a full session', () => {
  for (const endpoint of allEndpoints) {
    if (endpoint.permission) expect(endpoint.access ?? 'full', endpoint.path).toBe('full');
  }
});

it('has API documentation that matches the endpoints', () => {
  const script = fileURLToPath(new URL('../scripts/generate-docs.ts', import.meta.url));
  execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' });
});
