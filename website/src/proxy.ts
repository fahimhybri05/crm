import { NextResponse, type NextRequest } from 'next/server';

const apiOrigin = (() => {
  const url = process.env.WEBSITE_API_URL ?? process.env.API_URL ?? 'http://127.0.0.1:4000';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
})();
const TURNSTILE = 'https://challenges.cloudflare.com';

/**
 * A content security policy whose nonce lets only this site's own scripts run. The lead form may
 * call the CRM API, and Cloudflare Turnstile when it is on.
 */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const isDevelopment = process.env.NODE_ENV === 'development';
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${TURNSTILE}${isDevelopment ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin} ${TURNSTILE}`,
    `frame-src ${TURNSTILE}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', policy);
  response.headers.set('x-content-type-options', 'nosniff');
  response.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|api/revalidate|favicon.ico|robots.txt|sitemap.xml).*)'],
};
