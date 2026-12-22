import type { Permission } from '@crm/domain';
import type { z } from 'zod';
import type { ErrorCode } from './errors.js';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT';

/**
 * One API endpoint. The server validates with it, the admin client gets its types from it, and
 * docs/api is generated from it.
 */
export interface Endpoint {
  method: HttpMethod;
  /** Path below /api/v1, with parameters written as :id. */
  path: string;
  tag: string;
  summary: string;
  /** Behaviour a caller cannot guess from the schemas. */
  notes?: readonly string[];
  /**
   * public: no session. partial: signed in, but a password change or two-factor step may be
   * pending. full (default): fully signed in.
   */
  access?: 'public' | 'partial' | 'full';
  permission?: Permission;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** The body is multipart/form-data with one file field named "file". */
  upload?: boolean;
  /** Requires an If-Match header that holds the record's current version. */
  ifMatch?: boolean;
  /** Requires an Idempotency-Key header, so that a retry cannot repeat the action. */
  idempotent?: boolean;
  status?: 200 | 201 | 202 | 204;
  /** null: no body. "csv": a CSV file. "file": a stored file in its own content type. */
  response: z.ZodType | null | 'csv' | 'file';
  errors?: readonly ErrorCode[];
  /** Requests a minute for one client address, when stricter than the default. */
  rateLimit?: number;
  example?: { body?: unknown; response?: unknown };
}

export const endpoint = <const E extends Endpoint>(definition: E): E => definition;

type Output<S> = S extends z.ZodType ? z.output<S> : undefined;
type Input<S> = S extends z.ZodType ? z.input<S> : undefined;
type Field<E, K extends string> = E extends Record<K, infer S> ? S : undefined;

/** Validated request, as the server's handler receives it. */
export interface RequestOf<E extends Endpoint> {
  params: Output<Field<E, 'params'>>;
  query: Output<Field<E, 'query'>>;
  body: Output<Field<E, 'body'>>;
}

/** Request, as the client sends it. */
export interface ClientRequestOf<E extends Endpoint> {
  params?: Input<Field<E, 'params'>>;
  query?: Input<Field<E, 'query'>>;
  body?: Input<Field<E, 'body'>>;
}

export type ResponseOf<E extends Endpoint> = E['response'] extends z.ZodType
  ? z.output<E['response']>
  : E['response'] extends 'csv'
    ? string
    : E['response'] extends 'file'
      ? Uint8Array
      : undefined;

export interface ClientOptions {
  /** Sent as If-Match. */
  version?: number;
  /** Sent as Idempotency-Key. Reuse it when you repeat the same action after a failure. */
  idempotencyKey?: string;
}

export interface HttpRequest {
  method: HttpMethod;
  /** Path and query string below /api/v1. */
  url: string;
  headers: Record<string, string>;
  body?: string;
}

/** Turns a typed request into the HTTP request that the endpoint expects. */
export function toHttpRequest<E extends Endpoint>(
  definition: E,
  request: ClientRequestOf<E> = {},
  options: ClientOptions = {},
): HttpRequest {
  const params = (request.params ?? {}) as Record<string, string>;
  const path = definition.path.replace(/:(\w+)/g, (_, name: string) =>
    encodeURIComponent(params[name] ?? ''),
  );
  const query = new URLSearchParams(
    Object.entries((request.query ?? {}) as Record<string, unknown>).flatMap(
      ([name, value]): [string, string][] =>
        value === undefined || value === null ? [] : [[name, String(value)]],
    ),
  ).toString();
  return {
    method: definition.method,
    url: query ? `${path}?${query}` : path,
    headers: {
      ...(request.body !== undefined && { 'content-type': 'application/json' }),
      ...(options.version !== undefined && { 'if-match': `"${options.version}"` }),
      ...(options.idempotencyKey && { 'idempotency-key': options.idempotencyKey }),
    },
    ...(request.body !== undefined && { body: JSON.stringify(request.body) }),
  };
}

/** Every error code that an endpoint can return, including those that apply to all endpoints. */
export function errorCodesOf(definition: Endpoint): ErrorCode[] {
  const { access, body, query, params } = definition;
  return [
    ...new Set<ErrorCode>([
      ...(body || query || params || definition.ifMatch || definition.idempotent
        ? (['validation_failed'] as const)
        : []),
      ...(definition.idempotent ? (['idempotency_key_required'] as const) : []),
      ...(access === 'public' ? [] : (['not_signed_in'] as const)),
      ...(access
        ? []
        : ([
            'two_factor_required',
            'password_change_required',
            'two_factor_setup_required',
          ] as const)),
      ...(definition.permission ? (['forbidden'] as const) : []),
      ...(definition.method === 'GET' ? [] : (['origin_not_allowed'] as const)),
      ...(definition.ifMatch ? (['if_match_required', 'version_conflict'] as const) : []),
      ...(definition.errors ?? []),
      'rate_limited',
      'internal_error',
    ]),
  ];
}
