import { agentPay } from './agent-pay.js';
import { agreements, files } from './agreements.js';
import { auth, users } from './auth.js';
import { commission } from './commission.js';
import type { Endpoint } from './endpoint.js';
import { exceptions, imports, reports, system } from './operations.js';
import { orderStatuses } from './order-statuses.js';
import { customers, orders } from './orders.js';
import { savedViews } from './saved-views.js';
import { audit, policies, reference } from './reference.js';

export * from './endpoint.js';
export * from './errors.js';
export { orderFilters } from './orders.js';
export { AGREEMENT_ITEM_STATUSES } from './agreements.js';
export { normalizeViewQuery } from './saved-views.js';
export { ORDER_EXPORT_COLUMNS, type OrderExportColumn } from './operations.js';

export const api = {
  auth,
  users,
  orders,
  orderStatuses,
  savedViews,
  customers,
  exceptions,
  imports,
  agreements,
  files,
  reports,
  agentPay,
  commission,
  reference,
  policies,
  audit,
  system,
};

export const allEndpoints: readonly Endpoint[] = Object.values(api).flatMap((group) =>
  Object.values<Endpoint>(group),
);
