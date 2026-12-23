import { businessPolicySchema } from '@crm/domain';
import { z } from 'zod';
import { dateOnly, id, idParams, page, pageQuery, text, timestamp, version } from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'reference';
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_]{1,50}$/)
  .describe('Letters, digits and underscores; cannot be changed later');

const agentSchema = z.object({
  id,
  version,
  code: z.string(),
  displayName: z.string(),
  team: z.string().nullable(),
  active: z.boolean(),
  aliases: z.array(z.object({ system: z.string(), alias: z.string() })),
});
const sourceSchema = z.object({
  id,
  version,
  code: z.string(),
  name: z.string(),
  active: z.boolean(),
});
const productSchema = z.object({
  id,
  version,
  code: z.string(),
  name: z.string(),
  category: z.string(),
  speedMbps: z.int().nullable(),
  active: z.boolean(),
  aliases: z.array(z.string()),
});
const items = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) });
const changeNote =
  'Set "active" to false to hide a record from new orders. Existing orders keep it.';

export const reference = {
  agents: endpoint({
    method: 'GET',
    path: '/agents',
    tag,
    summary: 'List agents with their aliases',
    permission: 'orders.view',
    response: items(agentSchema),
  }),
  createAgent: endpoint({
    method: 'POST',
    path: '/agents',
    tag,
    summary: 'Add an agent',
    permission: 'reference.manage',
    body: z.object({ code, displayName: text(191), team: text(191).nullish() }),
    status: 201,
    response: agentSchema,
    errors: ['already_exists'],
  }),
  updateAgent: endpoint({
    method: 'PATCH',
    path: '/agents/:id',
    tag,
    summary: 'Change an agent',
    notes: [changeNote],
    permission: 'reference.manage',
    params: idParams,
    ifMatch: true,
    body: z
      .object({ displayName: text(191), team: text(191).nullable(), active: z.boolean() })
      .partial(),
    response: agentSchema,
    errors: ['not_found'],
  }),
  addAgentAlias: endpoint({
    method: 'POST',
    path: '/agents/:id/aliases',
    tag,
    summary: 'Map a portal login or folder name to an agent',
    notes: ['An alias belongs to one agent per system. Letter case is ignored.'],
    permission: 'reference.manage',
    params: idParams,
    body: z.object({ system: z.enum(['oasys', 'folder']), alias: text(191) }),
    status: 201,
    response: agentSchema,
    errors: ['not_found', 'already_exists'],
  }),
  sources: endpoint({
    method: 'GET',
    path: '/lead-sources',
    tag,
    summary: 'List lead sources',
    permission: 'orders.view',
    response: items(sourceSchema),
  }),
  createSource: endpoint({
    method: 'POST',
    path: '/lead-sources',
    tag,
    summary: 'Add a lead source',
    permission: 'reference.manage',
    body: z.object({ code, name: text(191) }),
    status: 201,
    response: sourceSchema,
    errors: ['already_exists'],
  }),
  updateSource: endpoint({
    method: 'PATCH',
    path: '/lead-sources/:id',
    tag,
    summary: 'Change a lead source',
    notes: [changeNote],
    permission: 'reference.manage',
    params: idParams,
    ifMatch: true,
    body: z.object({ name: text(191), active: z.boolean() }).partial(),
    response: sourceSchema,
    errors: ['not_found'],
  }),
  products: endpoint({
    method: 'GET',
    path: '/products',
    tag,
    summary: 'List products with their import aliases',
    permission: 'orders.view',
    response: items(productSchema),
  }),
  createProduct: endpoint({
    method: 'POST',
    path: '/products',
    tag,
    summary: 'Add a product',
    permission: 'reference.manage',
    body: z.object({
      code,
      name: text(191),
      category: z.enum(['internet', 'tv', 'security', 'phone', '5g', 'business', 'mobile']),
      speedMbps: z.int().positive().nullish(),
    }),
    status: 201,
    response: productSchema,
    errors: ['already_exists'],
  }),
  updateProduct: endpoint({
    method: 'PATCH',
    path: '/products/:id',
    tag,
    summary: 'Change a product',
    notes: [changeNote],
    permission: 'reference.manage',
    params: idParams,
    ifMatch: true,
    body: z.object({ name: text(191), active: z.boolean() }).partial(),
    response: productSchema,
    errors: ['not_found'],
  }),
  addProductAlias: endpoint({
    method: 'POST',
    path: '/products/:id/aliases',
    tag,
    summary: 'Add a spelling that imports should recognise',
    permission: 'reference.manage',
    params: idParams,
    body: z.object({ alias: text(191) }),
    status: 201,
    response: productSchema,
    errors: ['not_found', 'already_exists'],
  }),
};

const policySchema = z.object({
  version: z.int(),
  effectiveFrom: dateOnly,
  config: businessPolicySchema,
  reason: z.string(),
  createdAt: timestamp,
  createdBy: z.string(),
});

export const policies = {
  list: endpoint({
    method: 'GET',
    path: '/policies',
    tag: 'policies',
    summary: 'List business policy versions, newest first',
    permission: 'orders.view',
    response: z.object({
      currentVersion: z.int().describe('The version in force today'),
      items: z.array(policySchema),
    }),
  }),
  create: endpoint({
    method: 'POST',
    path: '/policies',
    tag: 'policies',
    summary: 'Change business rules by adding a policy version',
    notes: [
      'Send the whole configuration, not only the changed fields.',
      'A saved version can never be edited. To undo a change, add another version.',
      'Existing orders are not changed. The nightly check uses the version in force that day.',
      'The start date cannot be in the past.',
    ],
    permission: 'policies.manage',
    body: z.object({
      effectiveFrom: dateOnly,
      config: businessPolicySchema,
      reason: text(1000),
    }),
    status: 201,
    response: policySchema,
  }),
};

const auditEntry = z.object({
  id,
  at: timestamp,
  actor: z.string(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string(),
  diff: z.unknown().describe('Changed fields; personal values are hidden'),
  ip: z.string().nullable(),
});

export const audit = {
  list: endpoint({
    method: 'GET',
    path: '/audit',
    tag: 'audit',
    summary: 'Search the audit log, newest first',
    permission: 'audit.view',
    query: pageQuery.extend({
      entity: z.string().max(50).optional(),
      entityId: z.string().max(191).optional(),
      actorId: id.optional(),
      from: dateOnly.optional(),
      to: dateOnly.optional(),
    }),
    response: page(auditEntry),
  }),
};
