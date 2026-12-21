import { agentPay } from './agent-pay.js';
import { auth, users } from './auth.js';
import type { Endpoint } from './endpoint.js';
import { exceptions, imports, reports, system } from './operations.js';
import { orderStatuses } from './order-statuses.js';
import { customers, orders } from './orders.js';
import { audit, policies, reference } from './reference.js';

export * from './endpoint.js';
export * from './errors.js';
export { orderFilters } from './orders.js';

export const api = {
  auth,
  users,
  orders,
  orderStatuses,
  customers,
  exceptions,
  imports,
  reports,
  agentPay,
  reference,
  policies,
  audit,
  system,
};

export const allEndpoints: readonly Endpoint[] = Object.values(api).flatMap((group) =>
  Object.values<Endpoint>(group),
);
