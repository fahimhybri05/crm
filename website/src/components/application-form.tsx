'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Consent, Field, Labelled, useFormToken, useTurnstile } from './form-parts';

export interface ApplicationSettings {
  apiUrl: string;
  consentText: string;
  successMessage: string;
  turnstileSiteKey: string | null;
}

type Errors = Partial<Record<string, string>>;
const SHOWN_FIELDS = new Set([
  'name',
  'phone',
  'email',
  'city',
  'experience',
  'message',
  'consent',
]);

/** The "Become an agent" form. The visitor's browser sends it straight to the CRM's public API. */
export function ApplicationForm({ settings }: { settings: ApplicationSettings }) {
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const token = useFormToken(settings.apiUrl);
  const {
    token: captchaToken,
    element: captchaRef,
    reset: resetCaptcha,
  } = useTurnstile(settings.turnstileSiteKey, !sent);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const read = (name: string) => String(form.get(name) ?? '').trim();
    const found: Errors = {};
    if (!read('name')) found.name = 'Enter your name';
    if (read('phone').replace(/\D/g, '').length < 10)
      found.phone = 'Enter a phone number with its area code';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(read('email'))) found.email = 'Enter your email';
    if (!form.get('consent')) found.consent = 'Agree to be contacted to send the form';
    if (settings.turnstileSiteKey && !captchaToken)
      found.captcha = 'Complete the check above the button';
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    const formToken = await token.get();
    if (!formToken) {
      setFailure('The form could not reach us. Check your connection and try again.');
      return;
    }
    setSending(true);
    try {
      const response = await fetch(`${settings.apiUrl}/public/agent-applications`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: read('name'),
          phone: read('phone'),
          email: read('email'),
          city: read('city') || null,
          experience: read('experience') || null,
          message: read('message') || null,
          consent: true,
          // Without the query or fragment, which can carry tracking ids or an email address.
          sourcePage: `${window.location.origin}${window.location.pathname}`.slice(0, 2000),
          website: read('website') || null,
          formToken,
          turnstileToken: captchaToken,
        }),
      });
      if (response.ok) {
        setSent(true);
        return;
      }
      const problem = (await response.json().catch(() => null)) as {
        code?: string;
        issues?: { path: string; message: string }[];
      } | null;
      const shown = (problem?.issues ?? []).filter((issue) => SHOWN_FIELDS.has(issue.path));
      if (shown.length > 0) {
        setErrors(Object.fromEntries(shown.map((issue) => [issue.path, issue.message])));
      } else if (problem?.code === 'captcha_failed') {
        setFailure('The spam check did not pass. Complete it again and send the form.');
      } else if (response.status === 429) {
        setFailure('Too many tries from your connection. Wait a minute and try again.');
      } else {
        setFailure('The form could not be sent. Try again, or call us.');
      }
    } catch {
      setFailure('The form could not reach us. Check your connection and try again.');
    } finally {
      // A Turnstile answer is good for one try, whatever came back.
      resetCaptcha();
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div role="status" className="space-y-2 py-4">
        <p className="font-display text-2xl font-bold">Application sent</p>
        <p className="text-lg text-muted">{settings.successMessage}</p>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={onSubmit}
      className="space-y-4"
      aria-label="Your application"
    >
      <Field label="Your name" name="name" error={errors.name} autoComplete="name" required />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Phone"
          name="phone"
          type="tel"
          error={errors.phone}
          autoComplete="tel"
          required
        />
        <Field
          label="Email"
          name="email"
          type="email"
          error={errors.email}
          autoComplete="email"
          required
        />
      </div>
      <Field
        label="City (optional)"
        name="city"
        error={errors.city}
        autoComplete="address-level2"
      />
      <Labelled label="Sales experience (optional)" error={errors.experience}>
        {(props) => (
          <textarea
            {...props}
            name="experience"
            rows={3}
            maxLength={2000}
            className="field"
            placeholder="Where you sold, what, and for how long"
          />
        )}
      </Labelled>
      <Labelled label="Anything else (optional)" error={errors.message}>
        {(props) => (
          <textarea {...props} name="message" rows={3} maxLength={5000} className="field" />
        )}
      </Labelled>
      {/* People never see this field; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <Consent text={settings.consentText} error={errors.consent} />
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
      <button type="submit" className="btn w-full text-lg" disabled={sending}>
        {sending ? 'Sending…' : 'Send my application'}
      </button>
    </form>
  );
}
