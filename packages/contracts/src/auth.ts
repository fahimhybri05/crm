import { z } from 'zod';
import { ORDER_SCOPES } from '@crm/domain';
import {
  id,
  idParams,
  named,
  page,
  pageQuery,
  permission,
  queryFlag,
  text,
  timestamp,
  version,
} from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'auth';
const newPassword = z.string().min(12).max(200).describe('At least 12 characters');
const code = z.string().trim().min(6).max(20).describe('6-digit app code, or a recovery code');

export const sessionSchema = z.object({
  user: z.object({ id, email: z.string(), displayName: z.string() }),
  roles: z.array(z.string()),
  permissions: z.array(permission).describe('After the user’s own settings are applied'),
  agentId: id.nullable().describe('The agent this login belongs to'),
  orderScope: z
    .enum(ORDER_SCOPES)
    .describe('all: every order. assigned: orders assigned to the user. own: the agent’s orders'),
  next: z
    .enum(['two_factor', 'change_password', 'set_up_two_factor'])
    .nullable()
    .describe('Step needed before other endpoints work; null when fully signed in'),
  twoFactorEnabled: z.boolean(),
  twoFactorRequired: z
    .boolean()
    .describe('A role of the user requires two-factor sign-in, so it cannot be turned off'),
});

const roleSchema = z.object({
  code: z.string(),
  name: z.string(),
  requiresTwoFactor: z.boolean(),
  orderScope: z.enum(ORDER_SCOPES),
  showsCommission: z.boolean(),
  permissions: z.array(z.string()),
});

export const auth = {
  signIn: endpoint({
    method: 'POST',
    path: '/auth/sign-in',
    tag,
    summary: 'Sign in with email and password',
    notes: [
      'Sets the httpOnly cookie "crm_session". It lasts 8 hours, or ends after 1 hour without use.',
      'Ten wrong passwords lock the account for 15 minutes. The error stays the same while it is locked.',
      'Read "next" in the response: it names the step to show the user next.',
    ],
    access: 'public',
    body: z.object({ email: z.email().max(191), password: z.string().min(1).max(200) }),
    response: sessionSchema,
    errors: ['invalid_credentials'],
    rateLimit: 10,
    example: { body: { email: 'owner@example.com', password: 'correct horse battery' } },
  }),
  verifyTwoFactor: endpoint({
    method: 'POST',
    path: '/auth/two-factor/verify',
    tag,
    summary: 'Finish signing in with a two-factor code',
    notes: ['Each code works once. A recovery code is used up when accepted.'],
    access: 'partial',
    body: z.object({ code }),
    response: sessionSchema,
    errors: ['invalid_credentials'],
    rateLimit: 10,
    example: { body: { code: '123456' } },
  }),
  startTwoFactor: endpoint({
    method: 'POST',
    path: '/auth/two-factor/start',
    tag,
    summary: 'Create a two-factor secret to scan',
    notes: [
      'Show "uri" as a QR code. Nothing changes until the first code is confirmed.',
      'Returns 409 if two-factor is already on.',
    ],
    access: 'partial',
    response: z.object({ secret: z.string(), uri: z.string() }),
    errors: ['already_exists', 'two_factor_required'],
  }),
  confirmTwoFactor: endpoint({
    method: 'POST',
    path: '/auth/two-factor/confirm',
    tag,
    summary: 'Turn on two-factor sign-in',
    notes: ['Returns ten recovery codes. They are shown only this once.'],
    access: 'partial',
    body: z.object({ code }),
    response: z.object({ recoveryCodes: z.array(z.string()) }),
    errors: ['invalid_credentials', 'already_exists', 'two_factor_required'],
    rateLimit: 10,
  }),
  disableTwoFactor: endpoint({
    method: 'POST',
    path: '/auth/two-factor/disable',
    tag,
    summary: 'Turn off your own two-factor sign-in',
    notes: [
      'Needs the current password and a current app code or an unused recovery code.',
      'Refused with 409 two_factor_mandatory while a role of the user requires two-factor sign-in; no role requires it unless a Super Admin turned that on (PUT /roles/:code/two-factor).',
      'Removes the secret and every recovery code, and signs out every other session of the user.',
      'A wrong password or code counts towards the account lockout, as at sign-in.',
    ],
    access: 'partial',
    body: z.object({ password: z.string().min(1).max(200), code }),
    status: 204,
    response: null,
    errors: ['invalid_credentials', 'two_factor_required', 'two_factor_mandatory', 'not_found'],
    rateLimit: 10,
  }),
  changePassword: endpoint({
    method: 'POST',
    path: '/auth/change-password',
    tag,
    summary: 'Change your own password',
    notes: ['Signs out every other session of the user.'],
    access: 'partial',
    body: z.object({ currentPassword: z.string().min(1).max(200), newPassword }),
    status: 204,
    response: null,
    errors: ['invalid_credentials', 'two_factor_required'],
    rateLimit: 10,
  }),
  me: endpoint({
    method: 'GET',
    path: '/auth/session',
    tag,
    summary: 'Read the current session',
    access: 'partial',
    response: sessionSchema,
  }),
  signOut: endpoint({
    method: 'POST',
    path: '/auth/sign-out',
    tag,
    summary: 'Sign out',
    access: 'partial',
    status: 204,
    response: null,
  }),
};

const orderScope = z.enum(ORDER_SCOPES);
const accessSchema = z
  .object({
    orderScope: orderScope.nullable(),
    canViewCommission: z.boolean().nullable(),
    canChangeStatus: z.boolean().nullable(),
    canExport: z.boolean().nullable(),
    canViewLeads: z.boolean().nullable(),
  })
  .describe(
    'The user’s own settings; null keeps what the roles give. A setting can take a permission away but never adds one.',
  );
const userSchema = z.object({
  id,
  version,
  email: z.string(),
  displayName: z.string(),
  active: z.boolean(),
  roles: z.array(z.string()),
  agent: named.nullable().describe('The agent this login belongs to'),
  access: accessSchema,
  twoFactorEnabled: z.boolean(),
  createdAt: timestamp,
});
const agentLink = id.nullable().describe('Agent from GET /agents; one login per agent');
const temporaryPassword = z.string().describe('Shown only once. The user must change it.');
const roleCodes = z.array(z.string().max(100)).min(1).describe('Role codes from GET /roles');

export const users = {
  list: endpoint({
    method: 'GET',
    path: '/users',
    tag: 'users',
    summary: 'List users',
    permission: 'users.manage',
    query: pageQuery.extend({ active: queryFlag.optional() }),
    response: page(userSchema),
  }),
  create: endpoint({
    method: 'POST',
    path: '/users',
    tag: 'users',
    summary: 'Create a user',
    permission: 'users.manage',
    body: z.object({
      email: z.email().max(191),
      displayName: text(191),
      roles: roleCodes,
      agentId: agentLink.optional(),
      access: accessSchema.partial().optional(),
    }),
    status: 201,
    response: z.object({ user: userSchema, temporaryPassword }),
    errors: ['already_exists', 'invalid_reference'],
    example: {
      body: { email: 'finance@example.com', displayName: 'Finance', roles: ['finance'] },
    },
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/users/:id',
    tag: 'users',
    summary: 'Change a user’s name, roles, agent, access or active state',
    notes: [
      'Deactivating a user, or changing roles, agent or access, ends their sessions.',
      'You cannot deactivate yourself or change your own roles, agent or access.',
    ],
    permission: 'users.manage',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        displayName: text(191),
        roles: roleCodes,
        active: z.boolean(),
        agentId: agentLink,
        access: accessSchema.partial(),
      })
      .partial(),
    response: userSchema,
    errors: ['not_found', 'invalid_reference', 'already_exists'],
  }),
  resetAccess: endpoint({
    method: 'POST',
    path: '/users/:id/reset-access',
    tag: 'users',
    summary: 'Reset a user’s password and two-factor',
    notes: ['Ends all their sessions. Use it when a user lost their password or phone.'],
    permission: 'users.manage',
    params: idParams,
    response: z.object({ temporaryPassword }),
    errors: ['not_found'],
  }),
  assignable: endpoint({
    method: 'GET',
    path: '/users/assignable',
    tag: 'users',
    summary: 'List the people an order can be assigned to',
    notes: ['Active users who can see assigned orders, sorted by name. Only names are returned.'],
    permission: 'orders.assign',
    response: z.object({ items: z.array(z.object({ id, name: z.string() })) }),
  }),
  roles: endpoint({
    method: 'GET',
    path: '/roles',
    tag: 'users',
    summary: 'List roles and their permissions',
    permission: 'users.manage',
    response: z.object({ items: z.array(roleSchema) }),
  }),
  setRoleTwoFactor: endpoint({
    method: 'PUT',
    path: '/roles/:code/two-factor',
    tag: 'users',
    summary: 'Require two-factor sign-in for a role, or stop requiring it',
    notes: [
      'Off by default for every role (ADR 0016): each user turns two-factor on or off on their account page.',
      'Turned on, users of the role without two-factor must set it up at their next request and cannot turn it off. Users who have it keep it when it is turned off.',
      'Setting the value the role already has changes nothing. Each change is audited.',
    ],
    permission: 'users.manage',
    params: z.object({ code: z.string().min(1).max(50) }),
    body: z.object({ required: z.boolean() }),
    response: roleSchema,
    errors: ['not_found'],
    example: { params: { code: 'super_admin' }, body: { required: false } },
  }),
};
