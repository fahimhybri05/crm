import { createHmac, timingSafeEqual } from 'node:crypto';

/** A token older than this is refused: the form was left open too long, or the token reused. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const signature = (secret: string, issuedAt: string): string =>
  createHmac('sha256', secret).update(`lead-form:${issuedAt}`).digest('hex').slice(0, 32);

/** `<issued at, ms>.<signature>`: the form fill time is measured from here, not by the client. */
export function issueFormToken(secret: string, now: Date): string {
  const issuedAt = String(now.getTime());
  return `${issuedAt}.${signature(secret, issuedAt)}`;
}

/**
 * True when the token was signed by this server, at least `minAgeMs` and at most a day ago.
 * A people-paced form passes; a bot that posts at once, or invents a token, does not.
 */
export function formTokenValid(
  token: string,
  secret: string,
  now: Date,
  minAgeMs: number,
): boolean {
  const match = /^(\d{13})\.([0-9a-f]{32})$/.exec(token);
  if (!match) return false;
  const [, issuedAt, given] = match as unknown as [string, string, string];
  const expected = Buffer.from(signature(secret, issuedAt));
  if (!timingSafeEqual(expected, Buffer.from(given))) return false;
  const age = now.getTime() - Number(issuedAt);
  return age >= minAgeMs && age <= MAX_AGE_MS;
}
