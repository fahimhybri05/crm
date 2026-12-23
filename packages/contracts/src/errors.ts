import { z } from 'zod';

/** Stable error codes. Clients may branch on these; never rename one. */
export const ERROR_CODES = {
  validation_failed: [400, 'The request is not valid. See "issues" for each field.'],
  idempotency_key_required: [400, 'The Idempotency-Key header is missing.'],
  not_signed_in: [401, 'There is no valid session.'],
  invalid_credentials: [401, 'The email, password or code is wrong.'],
  two_factor_required: [403, 'The session still needs a two-factor code.'],
  two_factor_setup_required: [403, 'The role requires two-factor sign-in, which is not set up.'],
  password_change_required: [403, 'The temporary password must be changed first.'],
  forbidden: [403, 'The user does not have the required permission.'],
  origin_not_allowed: [403, 'The request came from another website.'],
  not_found: [404, 'The record does not exist.'],
  version_conflict: [409, 'The record changed since it was read. Reload it and try again.'],
  already_exists: [409, 'A record with the same unique value exists.'],
  duplicate_account: [409, 'Another order uses this account. Link them as a renewal or add-on.'],
  idempotency_key_reused: [409, 'The Idempotency-Key was already used for a different request.'],
  request_in_progress: [
    409,
    'A request with this Idempotency-Key is still running. Retry shortly.',
  ],
  commission_month_closed: [
    409,
    'The commission month is closed. Changes go to the current open month.',
  ],
  commission_month_open: [409, 'Close the commission month first.'],
  suggestion_changed: [
    409,
    'The suggestion changed since it was shown, for example the install count or the rules. Reload it.',
  ],
  commission_month_paid: [
    409,
    'An agent payout of this month is marked paid. Unmark it before reopening the month.',
  ],
  agreement_not_ready: [409, 'The uploaded agreement is not in a state that allows this action.'],
  agreement_file_removed: [409, 'The agreement file was removed under the retention rules.'],
  two_factor_mandatory: [
    409,
    'A role of the user requires two-factor sign-in, so it cannot be turned off.',
  ],
  not_manual_line: [409, 'The line is not of a product whose commission is typed per order line.'],
  batch_full: [409, 'The upload batch holds as many files as allowed. Start a new batch.'],
  order_not_deletable: [
    409,
    'Only a draft or cancelled order with no commission owed can be deleted. Cancel it first.',
  ],
  lead_converted: [409, 'The lead was converted to an order, so its status no longer changes.'],
  import_already_uploaded: [409, 'The same file was already imported.'],
  statement_applied: [409, 'The statement was applied, so it no longer changes.'],
  statement_not_mapped: [409, 'Map the statement columns first.'],
  import_not_ready: [409, 'The import is not in a state that allows this action.'],
  import_unconfirmed: [409, 'The import uses business meanings that are not confirmed yet.'],
  import_changed_since: [
    409,
    'Orders from this import were changed later, so it cannot be undone.',
  ],
  retention_disabled: [
    409,
    'The scheduled purge is switched off. Switch it on under Business rules first.',
  ],
  purge_count_changed: [
    409,
    'The number of records due changed since the list was shown. Reload it and confirm again.',
  ],
  purge_blocked: [
    409,
    'The customer has an order still running or commission not settled, so the personal data must stay.',
  ],
  already_purged: [409, 'The personal data of this record was already removed.'],
  if_match_required: [428, 'The If-Match header is missing.'],
  file_too_large: [413, 'The file is too large.'],
  transition_not_allowed: [422, 'The status cannot change this way.'],
  override_reason_required: [422, 'A forced change needs a reason.'],
  contact_required: [422, 'A booked order needs more contact details.'],
  install_date_required: [422, 'This status needs an install date.'],
  invalid_reference: [422, 'A linked record does not exist or is inactive.'],
  status_is_default: [422, 'The default status of a stage must stay active.'],
  step_needs_override: [
    422,
    'A step against the stage line must be marked as needing an override.',
  ],
  invalid_file: [422, 'The file is not of the expected type or cannot be read.'],
  captcha_failed: [422, 'The spam check failed. Reload the page and send the form again.'],
  rate_limited: [429, 'There were too many requests. Wait and try again.'],
  internal_error: [
    500,
    'Something failed on the server. Use the request ID to find the log entry.',
  ],
} as const satisfies Record<string, readonly [number, string]>;

export type ErrorCode = keyof typeof ERROR_CODES;

/** RFC 9457 problem details. */
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.int(),
  code: z.string(),
  detail: z.string().optional(),
  requestId: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type Problem = z.infer<typeof problemSchema>;
