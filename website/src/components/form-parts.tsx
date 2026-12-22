'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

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

interface ControlProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

export function Labelled({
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

export function Field({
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

export function Consent({ text, error }: { text: string; error: string | undefined }) {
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
 * took. The same token serves every send from this form until it is a day old. Never fetch a new
 * one after a send: the server takes a token younger than the minimum fill time for a bot and
 * quietly drops the send, so a quick retry would be lost.
 */
export function useFormToken(apiUrl: string) {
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
  };
}

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** Cloudflare Turnstile, loaded only when the settings turn it on. */
export function useTurnstile(siteKey: string | null, active: boolean) {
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
