import { adSpend, multiplierSuggestions } from './ad-spend.js';
import { agentPay } from './agent-pay.js';
import { agreements, files, orderAgreements } from './agreements.js';
import { auth, users } from './auth.js';
import { cmsPages, publicPages } from './cms.js';
import { commission } from './commission.js';
import type { Endpoint } from './endpoint.js';
import { exceptions, imports, reports, system } from './operations.js';
import { orderStatuses } from './order-statuses.js';
import { customers, orders } from './orders.js';
import { leadStatuses, leads } from './leads.js';
import { notifications } from './notifications.js';
import { apiTokens } from './api-tokens.js';
import { applicants, publicServices } from './public-services.js';
import { reconciliation } from './reconciliation.js';
import { retention } from './retention.js';
import { savedViews } from './saved-views.js';
import { audit, policies, reference } from './reference.js';
import { outbox, pricingPlans, publicSite, siteSettingsApi } from './website.js';

export * from './endpoint.js';
export * from './errors.js';
export { MAX_AD_SPEND_MONTHS } from './ad-spend.js';
export {
  DEFAULT_PROVIDER,
  MAX_STATEMENT_BYTES,
  MAX_STATEMENT_CELL,
  MAX_STATEMENT_COLUMNS,
  MAX_STATEMENT_ROWS,
  STATEMENT_HIGHLIGHTS,
  STATEMENT_REVIEW_REASONS,
  statementMapping,
} from './reconciliation.js';
export { orderFilters, ORDER_SORTS, orderSort, type OrderSort } from './orders.js';
export { AGREEMENT_ITEM_STATUSES } from './agreements.js';
export { normalizeViewQuery } from './saved-views.js';
export { ORDER_EXPORT_COLUMNS, REPORT_EXPORTS, type OrderExportColumn } from './operations.js';
export { leadFilters } from './leads.js';
export {
  linkTarget,
  PAGE_BLOCK_TYPES,
  PAGE_SLUG_PATTERN,
  pagePath,
  pageSaveBody,
  pageBlock,
  pageBody,
  type PageBlock,
  type PageBlockInput,
  type PageBody,
} from './cms.js';
export { STARTER_PAGES } from './cms-starter.js';
export {
  DEFAULT_SITE_SETTINGS,
  PLAN_CATEGORIES,
  publicLeadBody,
  siteSettings as siteSettingsSchema,
  type SiteSettings,
} from './website.js';

export const api = {
  auth,
  notifications,
  users,
  orders,
  orderStatuses,
  savedViews,
  customers,
  leads,
  leadStatuses,
  pricingPlans,
  siteSettings: siteSettingsApi,
  publicSite,
  publicServices,
  applicants,
  apiTokens,
  retention,
  cmsPages,
  publicPages,
  outbox,
  exceptions,
  imports,
  agreements,
  orderAgreements,
  files,
  reports,
  agentPay,
  commission,
  multiplierSuggestions,
  reconciliation,
  adSpend,
  reference,
  policies,
  audit,
  system,
};

export const allEndpoints: readonly Endpoint[] = Object.values(api).flatMap((group) =>
  Object.values<Endpoint>(group),
);
