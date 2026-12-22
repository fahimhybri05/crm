'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

export interface LeadFormSettings {
  apiUrl: string;
  emailRequired: boolean;
  services: { code: string; label: string }[];
  consentText: string;
  successMessage: string;
  turnstileSiteKey: string | null;
  serviceProvinces: string[];
  provinces: { code: string; name: string }[];
}

interface Props {
  settings: LeadFormSettings;
  /** Ask for the address first, then the contact details, as in the page hero. */
  addressFirst: boolean;
  serviceInterest: string | null;
  submitLabel?: string;
}

type Errors = Partial<Record<string, string>>;
type Stage = 'address' | 'contact' | 'sent';

const POSTAL = /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/;
/** Fields of the address step; a server error on one of them sends the visitor back there. */
const ADDRESS_FIELDS = new Set(['address', 'street', 'city', 'province', 'postalCode']);
/** Fields this form shows an error next to. */
const SHOWN_FIELDS = new Set([
  ...ADDRESS_FIELDS,
  'name',
  'phone',
  'email',
  'serviceInterest',
  'message',
  'consent',
]);
/** The API refuses a form token after 24 hours; a token older than this is fetched again. */
const TOKEN_MAX_AGE_MS = 23 * 60 * 60 * 1000;

declare global {
  interface Window {
    turnstile?: {
      render(element: HTMLElement, options: Record<string, unknown>): string;
      reset(id: string): void;
      remove(id: string): void;
    };
  }
}

/** The lead form (spec §4.3). The visitor's browser sends it straight to the CRM's public API. */
export function LeadForm({ settings, addressFirst, serviceInterest, submitLabel }: Props) {
  const [stage, setStage] = useState<Stage>(addressFirst ? 'address' : 'contact');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [address, setAddress] = useState({ street: '', city: '', province: '', postalCode: '' });
  const token = useFormToken(settings.apiUrl);
  const {
    element: captchaRef,
    token: captchaToken,
    reset: resetCaptcha,
  } = useTurnstile(settings.turnstileSiteKey, stage === 'contact');
  const contactHeading = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (stage === 'contact' && addressFirst) contactHeading.current?.focus();
  }, [stage, addressFirst]);

  // After a refused send, the cursor goes to the first field that needs fixing.
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const checkAddress = (form: FormData): Errors => {
    const found: Errors = {};
    const postal = String(form.get('postalCode') ?? '').trim();
    if (!POSTAL.test(postal)) found.postalCode = 'Use a Canadian postal code, such as V6B 1A1';
    const province = String(form.get('province') ?? '');
    if (!province) found.province = 'Choose a province';
    else if (
      settings.serviceProvinces.length > 0 &&
      !settings.serviceProvinces.includes(province)
    ) {
      const name = settings.provinces.find((item) => item.code === province)?.name ?? province;
      found.province = `We do not serve ${name} yet.`;
    }
    if (addressFirst && !String(form.get('street') ?? '').trim())
      found.street = 'Enter your street address';
    return found;
  };

  const onAddress = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const found = checkAddress(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setAddress({
      street: String(form.get('street') ?? '').trim(),
      city: String(form.get('city') ?? '').trim(),
      province: String(form.get('province') ?? ''),
      postalCode: String(form.get('postalCode') ?? '').trim(),
    });
    setStage('contact');
  };

  const onContact = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const place = addressFirst
      ? address
      : {
          street: String(form.get('street') ?? '').trim(),
          city: String(form.get('city') ?? '').trim(),
          province: String(form.get('province') ?? ''),
          postalCode: String(form.get('postalCode') ?? '').trim(),
        };
    const found: Errors = addressFirst ? {} : checkAddress(form);
    const name = String(form.get('name') ?? '').trim();
    const phone = String(form.get('phone') ?? '').trim();
    const email = String(form.get('email') ?? '').trim();
    if (!name) found.name = 'Enter your name';
    if (phone.replace(/\D/g, '').length < 10)
      found.phone = 'Enter a phone number with its area code';
    if (settings.emailRequired && !email) found.email = 'Enter your email';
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
      const params = new URLSearchParams(window.location.search);
      const utm = Object.fromEntries(
        ['source', 'medium', 'campaign', 'term', 'content'].flatMap((key) => {
          const value = params.get(`utm_${key}`);
          return value ? [[key, value.slice(0, 191)]] : [];
        }),
      );
      const street = [place.street, place.city, place.province].filter(Boolean).join(', ');
      const response = await fetch(`${settings.apiUrl}/public/leads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          phone,
          email: email || null,
          address: street || null,
          postalCode: place.postalCode,
          serviceInterest: String(form.get('serviceInterest') ?? '') || null,
          message: String(form.get('message') ?? '').trim() || null,
          consent: true,
          sourcePage: window.location.href.slice(0, 2000),
          referrer: document.referrer.slice(0, 2000) || null,
          utm: Object.keys(utm).length > 0 ? utm : null,
          website: String(form.get('website') ?? '') || null,
          formToken,
          turnstileToken: captchaToken,
        }),
      });
      if (response.ok) {
        setStage('sent');
        return;
      }
      const problem = (await response.json().catch(() => null)) as {
        code?: string;
        issues?: { path: string; message: string }[];
      } | null;
      resetCaptcha();
      token.renew();
      const issues = problem?.issues ?? [];
      const shown = issues.filter((issue) => SHOWN_FIELDS.has(issue.path));
      if (shown.length > 0) {
        if (addressFirst && shown.some((issue) => ADDRESS_FIELDS.has(issue.path))) {
          setStage('address');
        }
        setErrors(Object.fromEntries(shown.map((issue) => [issue.path, issue.message])));
        if (shown.length < issues.length) {
          setFailure('The form could not be sent. Check your details and try again, or call us.');
        }
      } else if (issues.length > 0) {
        setFailure('The form could not be sent. Check your details and try again, or call us.');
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
      setSending(false);
    }
  };

  if (stage === 'sent') {
    return (
      <div role="status" className="space-y-2 py-4">
        <p className="font-display text-2xl font-bold">Request sent</p>
        <p className="text-lg text-muted">{settings.successMessage}</p>
      </div>
    );
  }

  if (stage === 'address') {
    return (
      <form
        ref={formRef}
        noValidate
        onSubmit={onAddress}
        className="space-y-4"
        aria-label="Your address"
      >
        <AddressFields errors={errors} settings={settings} defaults={address} />
        <button type="submit" className="btn w-full text-lg">
          {submitLabel ?? 'Show my offers'}
        </button>
      </form>
    );
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={onContact}
      className="space-y-4"
      aria-label="Your contact details"
    >
      {addressFirst ? (
        <div className="flex items-start justify-between gap-3 rounded-xl bg-paper px-4 py-3">
          <p className="text-sm">
            <span className="block font-semibold">
              {[address.street, address.city].filter(Boolean).join(', ')}
            </span>
            <span className="text-muted">
              {address.province} {address.postalCode.toUpperCase()}
            </span>
          </p>
          <button
            type="button"
            className="text-sm font-semibold text-brand underline"
            onClick={() => setStage('address')}
          >
            Change
          </button>
        </div>
      ) : (
        <AddressFields errors={errors} settings={settings} defaults={address} compact />
      )}
      {addressFirst && (
        <h3
          ref={contactHeading}
          tabIndex={-1}
          className="font-display text-xl font-bold outline-none"
        >
          How should we reach you?
        </h3>
      )}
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
          label={settings.emailRequired ? 'Email' : 'Email (optional)'}
          name="email"
          type="email"
          error={errors.email}
          autoComplete="email"
          required={settings.emailRequired}
        />
      </div>
      {settings.services.length > 0 && (
        <Labelled label="Interested in" error={errors.serviceInterest}>
          {(props) => (
            <select
              {...props}
              name="serviceInterest"
              defaultValue={serviceInterest ?? ''}
              className="field"
            >
              <option value="">Not sure yet</option>
              {settings.services.map((service) => (
                <option key={service.code} value={service.code}>
                  {service.label}
                </option>
              ))}
            </select>
          )}
        </Labelled>
      )}
      <Labelled label="Message (optional)" error={errors.message}>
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
        {sending ? 'Sending…' : 'Send my request'}
      </button>
    </form>
  );
}

function AddressFields({
  errors,
  settings,
  defaults,
  compact = false,
}: {
  errors: Errors;
  settings: LeadFormSettings;
  defaults: { street: string; city: string; province: string; postalCode: string };
  compact?: boolean;
}) {
  const provinces =
    settings.serviceProvinces.length > 0
      ? settings.provinces.filter((item) => settings.serviceProvinces.includes(item.code))
      : settings.provinces;
  return (
    <>
      <Field
        label={compact ? 'Street address (optional)' : 'Street address'}
        name="street"
        error={errors.street ?? errors.address}
        autoComplete="street-address"
        defaultValue={defaults.street}
        placeholder="123 Main Street, unit 4"
        required={!compact}
      />
      <div className="grid gap-4 sm:grid-cols-[1.3fr_1fr_1fr]">
        <Field
          label="City"
          name="city"
          error={errors.city}
          autoComplete="address-level2"
          defaultValue={defaults.city}
        />
        <Labelled label="Province" error={errors.province}>
          {(props) => (
            <select
              {...props}
              name="province"
              defaultValue={defaults.province}
              autoComplete="address-level1"
              className="field"
            >
              <option value="">Choose</option>
              {provinces.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
        </Labelled>
        <Field
          label="Postal code"
          name="postalCode"
          error={errors.postalCode}
          autoComplete="postal-code"
          defaultValue={defaults.postalCode}
          placeholder="V6B 1A1"
          maxLength={7}
          required
        />
      </div>
    </>
  );
}

interface ControlProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

function Labelled({
  label,
  error,
  children,
}: {
  label: string;
  error: string | undefined;
  children: (props: ControlProps) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {children({
        id,
        'aria-invalid': Boolean(error),
        'aria-describedby': error ? `${id}-error` : undefined,
      })}
      {error && (
        <p id={`${id}-error`} className="text-sm text-[#b42318]">
          {error}
        </p>
      )}
    </div>
  );
}

function Field({
  label,
  name,
  error,
  type = 'text',
  ...rest
}: {
  label: string;
  name: string;
  error: string | undefined;
  type?: string;
  autoComplete?: string;
  defaultValue?: string;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
}) {
  return (
    <Labelled label={label} error={error}>
      {(props) => <input {...props} {...rest} name={name} type={type} className="field" />}
    </Labelled>
  );
}

function Consent({ text, error }: { text: string; error: string | undefined }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="flex items-start gap-3 text-sm text-muted">
        <input
          id={id}
          name="consent"
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <span>{text}</span>
      </label>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm text-[#b42318]">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The signed form token: fetched when the form shows, so the server can tell how long the visitor
 * took. A token is used once; a new one is fetched after a refused send.
 */
function useFormToken(apiUrl: string) {
  const pending = useRef<{ token: Promise<string | null>; fetchedAt: number } | null>(null);
  const fetchToken = () => ({
    fetchedAt: Date.now(),
    token: fetch(`${apiUrl}/public/form-token`)
      .then((response) => (response.ok ? (response.json() as Promise<{ token: string }>) : null))
      .then((body) => body?.token ?? null)
      .catch(() => null),
  });
  useEffect(() => {
    pending.current ??= fetchToken();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetched once, when the form first shows
  }, []);
  return {
    get: async () => {
      // A page left open overnight holds a token the API no longer accepts.
      if (!pending.current || Date.now() - pending.current.fetchedAt > TOKEN_MAX_AGE_MS) {
        pending.current = fetchToken();
      }
      const token = await pending.current.token;
      if (token === null) pending.current = null;
      return token;
    },
    renew: () => {
      pending.current = fetchToken();
    },
  };
}

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** Cloudflare Turnstile, loaded only when the settings turn it on. */
function useTurnstile(siteKey: string | null, active: boolean) {
  const element = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (!siteKey || !active) return;
    let cancelled = false;
    const render = () => {
      if (cancelled || !element.current || !window.turnstile || widget.current) return;
      widget.current = window.turnstile.render(element.current, {
        sitekey: siteKey,
        callback: (value: string) => setToken(value),
        'expired-callback': () => setToken(null),
      });
    };
    let script: HTMLScriptElement | null = null;
    if (window.turnstile) {
      render();
    } else {
      script = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT}"]`);
      if (!script) {
        script = document.createElement('script');
        script.src = TURNSTILE_SCRIPT;
        script.async = true;
        document.head.append(script);
      }
      script.addEventListener('load', render);
    }
    return () => {
      cancelled = true;
      script?.removeEventListener('load', render);
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
      // A token belongs to the removed widget, so it is not sent with a later form.
      setToken(null);
    };
  }, [siteKey, active]);
  return {
    element,
    token,
    reset: () => {
      if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
      setToken(null);
    },
  };
}
