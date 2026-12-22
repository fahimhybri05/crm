import type { Config } from '../config.js';
import { ApiError } from '../common/api-error.js';
import { formTokenValid } from './form-token.js';
import { verifyTurnstile } from './turnstile.js';

/** The spam fields every public form sends. */
export interface PublicFormFields {
  website?: string | null;
  formToken: string;
  turnstileToken?: string | null;
}

/**
 * True for a submission a bot made: a filled honeypot, or a form token that is forged, too old or
 * too young. The caller answers as for a person and saves nothing, so bots learn nothing.
 */
export const isBotSubmission = (body: PublicFormFields, config: Config): boolean =>
  Boolean(body.website) ||
  !formTokenValid(body.formToken, config.appSecret, new Date(), config.leads.minFillMs);

/** The Turnstile site key, only when this server can check the answers. */
export const activeTurnstileKey = (siteKey: string | null, config: Config): string | null =>
  siteKey && config.leads.turnstileSecret ? siteKey : null;

/** Checks the Turnstile answer when Turnstile is on; throws captcha_failed when it fails. */
export async function requireTurnstile(
  body: PublicFormFields,
  siteKey: string | null,
  config: Config,
  ip: string,
): Promise<void> {
  const secret = config.leads.turnstileSecret;
  if (!activeTurnstileKey(siteKey, config) || !secret) return;
  const passed =
    Boolean(body.turnstileToken) &&
    (await verifyTurnstile(config.leads.turnstileVerifyUrl, secret, body.turnstileToken ?? '', ip));
  if (!passed) throw new ApiError('captcha_failed');
}
