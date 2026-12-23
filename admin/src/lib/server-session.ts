import 'server-only';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import type { Session } from './session';

/** The business's time zone, in which "today" is counted for every user. */
export const businessTimeZone = (): string => process.env.BUSINESS_TIMEZONE || 'America/Vancouver';

/** Reads the session on the server, deduplicated per request. Returns null for a visitor; throws when the API is down. */
export const readSession = cache(async (): Promise<Session | null> => {
  const address = (await headers()).get('x-forwarded-for');
  const response = await fetch(
    `${process.env.API_URL ?? 'http://127.0.0.1:4000'}/api/v1/auth/session`,
    {
      headers: {
        cookie: (await cookies()).toString(),
        ...(address && { 'x-forwarded-for': address }),
      },
      cache: 'no-store',
    },
  );
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`The API answered ${response.status}`);
  return (await response.json()) as Session;
});
