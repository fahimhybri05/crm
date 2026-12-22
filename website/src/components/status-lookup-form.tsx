'use client';

import type { api, ResponseOf } from '@crm/contracts';
import { useState, type FormEvent } from 'react';
import { Field, useFormToken, useTurnstile } from './form-parts';

export interface StatusLookupSettings {
  apiUrl: string;
  turnstileSiteKey: string | null;
}

// Types only: the contract's schemas stay out of the browser bundle, as for the lead form.
type LookupReply = ResponseOf<typeof api.publicServices.lookupStatus>;
type FoundOrder = LookupReply['orders'][number];

type Result = { kind: 'found'; orders: FoundOrder[] } | { kind: 'not_found' };

const ACCOUNT = /^(099\d{8}|\d{9})$/;
const POSTAL = /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/;

const formatInstallDate = (date: string): string =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** The order status form: the account number and postal code go straight to the CRM. */
export function StatusLookupForm({ settings }: { settings: StatusLookupSettings }) {
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const token = useFormToken(settings.apiUrl);
  const {
    token: captchaToken,
    element: captchaRef,
    reset: resetCaptcha,
  } = useTurnstile(settings.turnstileSiteKey, true);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const accountNumber = String(form.get('accountNumber') ?? '').trim();
    const postalCode = String(form.get('postalCode') ?? '').trim();
    const found: Partial<Record<string, string>> = {};
    if (!ACCOUNT.test(accountNumber.replace(/[\s-]/g, '')))
      found.accountNumber = 'Enter the account number from your bill, such as 099-1234-5678';
    if (!POSTAL.test(postalCode)) found.postalCode = 'Use a Canadian postal code, such as V6B 1A1';
    if (settings.turnstileSiteKey && !captchaToken)
      found.captcha = 'Complete the check above the button';
    setErrors(found);
    setFailure(null);
    setResult(null);
    if (Object.keys(found).length > 0) return;
    const formToken = await token.get();
    if (!formToken) {
      setFailure('The form could not reach us. Check your connection and try again.');
      return;
    }
    setSending(true);
    try {
      const response = await fetch(`${settings.apiUrl}/public/order-status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          accountNumber,
          postalCode,
          website: String(form.get('website') ?? '') || null,
          formToken,
          turnstileToken: captchaToken,
        }),
      });
      if (response.ok) {
        const body = (await response.json()) as LookupReply;
        setResult(body.found ? { kind: 'found', orders: body.orders } : { kind: 'not_found' });
        return;
      }
      const problem = (await response.json().catch(() => null)) as { code?: string } | null;
      if (problem?.code === 'captcha_failed') {
        setFailure('The spam check did not pass. Complete it again and look up your order.');
      } else if (response.status === 429) {
        setFailure('Too many tries. For your security, try again later, or call us.');
      } else {
        setFailure('We could not look up your order. Try again, or call us.');
      }
    } catch {
      setFailure('The form could not reach us. Check your connection and try again.');
    } finally {
      // A Turnstile answer is good for one try, whatever came back.
      resetCaptcha();
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <form noValidate onSubmit={onSubmit} className="space-y-4" aria-label="Find your order">
        <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
          <Field
            label="Account number"
            name="accountNumber"
            error={errors.accountNumber}
            placeholder="099-1234-5678"
            maxLength={30}
            autoComplete="off"
            required
          />
          <Field
            label="Postal code of the service address"
            name="postalCode"
            error={errors.postalCode}
            autoComplete="postal-code"
            placeholder="V6B 1A1"
            maxLength={7}
            required
          />
        </div>
        {/* People never see this field; bots fill it in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label>
            Website
            <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        {settings.turnstileSiteKey && (
          <div>
            <div ref={captchaRef} />
            {errors.captcha && <p className="mt-1 text-sm text-[#b42318]">{errors.captcha}</p>}
          </div>
        )}
        {failure && (
          <p role="alert" className="rounded-xl bg-[#fef3f2] px-4 py-3 text-[#b42318]">
            {failure}
          </p>
        )}
        <button type="submit" className="btn w-full text-lg sm:w-auto" disabled={sending}>
          {sending ? 'Looking…' : 'Find my order'}
        </button>
      </form>
      <div role="status" aria-live="polite">
        {result?.kind === 'not_found' && (
          <p className="rounded-xl bg-paper px-4 py-3">
            We did not find an order with that account number and postal code. Check both against
            your bill, or call us.
          </p>
        )}
        {result?.kind === 'found' && (
          <ol className="space-y-3">
            {result.orders.map((order, index) => (
              <li key={index} className="rounded-xl border border-line px-5 py-4">
                <p className="font-display text-2xl font-bold">{order.stage}</p>
                {order.installDate && (
                  <p className="mt-1 text-muted">
                    Installation: {formatInstallDate(order.installDate)}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
