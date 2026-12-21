import { z } from 'zod';
import { dateOnly, id, idParams, text, version } from './common.js';
import { endpoint } from './endpoint.js';
import { orderFilters } from './orders.js';

const tag = 'saved-views';
const page = z.enum(['orders', 'installs']).describe('The list the view belongs to');

const savedView = z.object({
  id,
  version,
  page,
  name: z.string(),
  query: z.string().describe('The list\'s query string, for example "statusId=…&agentId=…"'),
});

/** The address keys each page may save, with the values they accept. Free text never fits. */
const VIEW_FIELDS = {
  orders: orderFilters
    .omit({ search: true })
    .extend({
      sort: z.enum(['-saleDate', 'saleDate', '-createdAt', 'createdAt']).optional(),
      limit: z.enum(['25', '50', '100', '200']).optional(),
    })
    .strict(),
  installs: z
    .object({
      range: z.enum(['today', 'tomorrow', 'week', 'date']).optional(),
      date: dateOnly.optional(),
      group: z.enum(['none', 'product', 'agent']).optional(),
    })
    .strict(),
} as const;
type ViewPage = keyof typeof VIEW_FIELDS;

/**
 * Checks a saved view's query string against the keys and values its page allows, and returns it
 * in a normal form, or null when it does not fit. Keeps names and other free text out of views.
 */
export function normalizeViewQuery(viewPage: ViewPage, value: string): string | null {
  const params = new URLSearchParams(value);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) return null;
  const fields = Object.fromEntries(params);
  if (!VIEW_FIELDS[viewPage].safeParse(fields).success) return null;
  return new URLSearchParams(
    Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)),
  ).toString();
}

const query = z
  .string()
  .max(2000)
  .describe(
    'The list\'s query string without the leading "?". Only the filter, sort and layout keys of the page are allowed; search text is not.',
  );

export const savedViews = {
  list: endpoint({
    method: 'GET',
    path: '/saved-views',
    tag,
    permission: 'orders.view',
    summary: "List the signed-in user's saved views for a page",
    notes: ['Each user sees only their own views.'],
    query: z.object({ page }),
    response: z.object({ items: z.array(savedView) }),
  }),
  create: endpoint({
    method: 'POST',
    path: '/saved-views',
    tag,
    permission: 'orders.view',
    summary: 'Save the current filters as a view',
    body: z.object({ page, name: text(100), query }).transform((view, context) => {
      const normal = normalizeViewQuery(view.page, view.query);
      if (normal === null) {
        context.addIssue({
          code: 'custom',
          path: ['query'],
          message: 'Only the filters, sort and layout of this page can be saved',
        });
        return z.NEVER;
      }
      return { ...view, query: normal };
    }),
    status: 201,
    response: savedView,
    errors: ['already_exists'],
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/saved-views/:id',
    tag,
    permission: 'orders.view',
    summary: 'Rename a view, change its filters, or remove it',
    params: idParams,
    ifMatch: true,
    body: z.object({ name: text(100), query, removed: z.literal(true) }).partial(),
    response: savedView,
    notes: [
      '"removed": true hides the view for good; it is kept in the database.',
      'A new "query" is checked against the page the view belongs to.',
    ],
    errors: ['not_found', 'already_exists', 'version_conflict'],
  }),
};
