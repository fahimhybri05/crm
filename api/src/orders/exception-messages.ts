const MESSAGES: Readonly<Record<string, string>> = {
  R1: 'The order is installed, but no commission is expected.',
  R2: 'The order was cancelled, but commission was paid. Expect a clawback.',
  R3: 'Commission was clawed back, but the order still shows as installed.',
  R4: 'Commission has not arrived in time.',
  R5: 'The order is still not installed long after the sale.',
  R6: 'The install date has passed. Confirm the install or cancel.',
  R7: 'Another order uses the same account.',
  R8: 'The portal login belongs to someone else. Choose who gets the credit.',
  IMPORT_STATUS_BLOCKED: 'The file has a status that cannot follow the current one.',
  IMPORT_NO_CONTACT_COLUMNS:
    'The file has no phone or email column, so contact details are missing.',
};

export function exceptionMessage(ruleCode: string, details: unknown): string {
  if (typeof details === 'object' && details && 'message' in details) {
    if (typeof details.message === 'string') return details.message;
  }
  return MESSAGES[ruleCode] ?? ruleCode;
}
