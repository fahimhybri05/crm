import { API_TOKEN_LIFETIMES, API_TOKEN_SCOPES } from '@crm/domain';
import { z } from 'zod';
import { id, idParams, page, pageQuery, text, timestamp, version } from './common.js';
import { endpoint } from './endpoint.js';

export const apiTokenScope = z.enum(API_TOKEN_SCOPES);

const apiToken = z.object({
  id,
  version,
  name: z.string(),
  hint: z.string().describe('The prefix and last four characters, such as crm_…a1b2'),
  scopes: z.array(apiTokenScope),
  owner: z.object({ id, name: z.string() }),
  expiresAt: timestamp,
  lastUsedAt: timestamp.nullable(),
  revokedAt: timestamp.nullable(),
  revokedBy: z.object({ id, name: z.string() }).nullable(),
  state: z.enum(['active', 'expired', 'revoked']),
  createdAt: timestamp,
});

const tag = 'api-tokens';

export const apiTokens = {
  list: endpoint({
    method: 'GET',
    path: '/api-tokens',
    tag,
    summary: 'List API tokens, newest first',
    notes: [
      'owner "me" (the default) lists your own tokens. owner "all" lists everyone\'s and needs users.manage as well.',
      'The token itself is never shown again; only its hint.',
    ],
    permission: 'api_tokens.manage',
    query: pageQuery.extend({
      owner: z.enum(['me', 'all']).default('me'),
      state: z.enum(['active', 'expired', 'revoked']).optional(),
    }),
    response: page(apiToken),
  }),
  create: endpoint({
    method: 'POST',
    path: '/api-tokens',
    tag,
    summary: 'Create an API token for yourself',
    notes: [
      'The answer holds the token once. Store it where the other system keeps secrets; the CRM keeps only its SHA-256.',
      'Send it as "Authorization: Bearer <token>". A token only reads: GET endpoints whose permission its scopes grant, plus the reveal of contact details with the contact_details scope. It never does more than its owner may do at the time of each request, and stops when the owner is deactivated.',
      'Needs a full sign-in, two-factor included; a token cannot create another token.',
      "A token cannot search customers or leads by phone number or email; a token stops while its owner lacks api_tokens.manage, and is revoked when an administrator deactivates its owner or resets the owner's sign-in.",
      'Audited as api_token.created.',
    ],
    permission: 'api_tokens.manage',
    body: z.object({
      name: text(100).describe('What uses the token, such as "Accounting export"'),
      scopes: z
        .array(apiTokenScope)
        .min(1)
        .max(API_TOKEN_SCOPES.length)
        .refine((scopes) => new Set(scopes).size === scopes.length, 'List each scope once'),
      lifetimeDays: z
        .union(API_TOKEN_LIFETIMES.map((days) => z.literal(days)))
        .default(90)
        .describe('30, 90 or 365 days'),
    }),
    status: 201,
    response: z.object({
      token: z.string().describe('Shown this once'),
      item: apiToken,
    }),
    example: {
      body: { name: 'Accounting export', scopes: ['orders', 'reports'], lifetimeDays: 90 },
    },
  }),
  revoke: endpoint({
    method: 'POST',
    path: '/api-tokens/:id/revoke',
    tag,
    summary: 'Revoke an API token',
    notes: [
      "Your own tokens; anyone's with users.manage. The token stops working at once. Revoking a revoked token changes nothing.",
      'Audited as api_token.revoked.',
    ],
    permission: 'api_tokens.manage',
    params: idParams,
    ifMatch: true,
    response: apiToken,
    errors: ['not_found'],
  }),
};
