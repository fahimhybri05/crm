import { z } from 'zod';

const TIMEOUT_MS = 5_000;

const answer = z.object({ success: z.boolean() });

/**
 * Asks Cloudflare whether a Turnstile token is genuine. A network failure counts as a failed check:
 * the visitor can send the form again, and no unchecked lead gets in.
 */
export async function verifyTurnstile(
  verifyUrl: string,
  secret: string,
  token: string,
  remoteIp: string | null,
): Promise<boolean> {
  const form = new URLSearchParams({ secret, response: token });
  if (remoteIp) form.set('remoteip', remoteIp);
  try {
    const response = await fetch(verifyUrl, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return false;
    const parsed = answer.safeParse(await response.json());
    return parsed.success && parsed.data.success;
  } catch {
    return false;
  }
}
