import { STATUS_TONES } from '@crm/domain';
import { z } from 'zod';
import { id, idParams, serviceStatus, text, version } from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'reference';

export const statusTone = z.enum(STATUS_TONES);

/** The configurable status an order shows. Its stage carries the meaning. */
export const orderStatusRef = z.object({
  id,
  code: z.string(),
  name: z.string(),
  tone: statusTone,
});

const step = z.object({
  statusId: id,
  needsOverride: z
    .boolean()
    .describe('The step needs the permission "orders.override" and a reason'),
});

const orderStatusSchema = z.object({
  id,
  version,
  code: z.string(),
  name: z.string(),
  stage: serviceStatus.describe('Fixed when the status is added; decides what the status means'),
  tone: statusTone,
  sortOrder: z.int(),
  active: z.boolean(),
  isDefault: z
    .boolean()
    .describe('The status the system uses for its stage, for example in imports'),
  isInstalled: z.boolean().describe('Earns commission'),
  isCancelled: z.boolean().describe('Ended without service, or disconnected after install'),
  isOpen: z.boolean().describe('Waiting for an install'),
  next: z.array(step).describe('The statuses an order can move to from this one'),
});

const code = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{1,50}$/)
  .describe('Letters, digits and underscores; cannot be changed later');

export const orderStatuses = {
  list: endpoint({
    method: 'GET',
    path: '/order-statuses',
    tag,
    summary: 'List order statuses and the steps between them',
    notes: ['Sorted by sortOrder. Inactive statuses are listed so that old orders can show them.'],
    permission: 'orders.view',
    response: z.object({ items: z.array(orderStatusSchema) }),
  }),
  create: endpoint({
    method: 'POST',
    path: '/order-statuses',
    tag,
    summary: 'Add an order status',
    notes: [
      'The stage cannot be changed later, because orders and their history depend on it.',
      'A new status has no steps. Add them with PATCH on this status and on the statuses that lead to it.',
    ],
    permission: 'reference.manage',
    body: z.object({
      code,
      name: text(100),
      stage: serviceStatus,
      tone: statusTone.default('neutral'),
      sortOrder: z.int().min(0).max(10_000).optional(),
    }),
    status: 201,
    response: orderStatusSchema,
    errors: ['already_exists'],
    example: { body: { code: 'tech_rescheduled', name: 'Tech rescheduled', stage: 'scheduled' } },
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/order-statuses/:id',
    tag,
    summary: 'Change an order status and the steps out of it',
    notes: [
      '"next" replaces every step out of this status. A step that goes against the stage line (for example from installed back to scheduled) must set "needsOverride".',
      '"isDefault": true makes this status the one the system uses for its stage. The previous default stays, as a normal status.',
      'The default status of a stage cannot be made inactive.',
    ],
    permission: 'reference.manage',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        name: text(100),
        tone: statusTone,
        sortOrder: z.int().min(0).max(10_000),
        active: z.boolean(),
        isDefault: z.literal(true),
        next: z.array(step).max(50),
      })
      .partial(),
    response: orderStatusSchema,
    errors: ['not_found', 'invalid_reference', 'status_is_default', 'step_needs_override'],
    example: {
      body: { next: [{ statusId: '01934f6a-0000-7000-8000-000000000004', needsOverride: false }] },
    },
  }),
};
