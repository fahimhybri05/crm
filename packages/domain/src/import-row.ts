import { parseAddress, type ParsedAddress } from './address.js';
import { parseBusinessDate, type IsoDate } from './dates.js';
import { classifyAccountNumber, isWirelineOrderNumber, type AccountType } from './identifiers.js';
import { mapLegacyPayout } from './legacy-payout.js';
import { SERVICE_STATUSES, type CommissionStatus, type ServiceStatus } from './lifecycle.js';
import { normalizeName, normalizePhone, parseProducts, type CustomerName } from './normalize.js';
import type { BusinessPolicy } from './policy.js';

export const IMPORT_FIELDS = [
  'name',
  'status',
  'products',
  'payout',
  'accountNumber',
  'orderNumber',
  'phone',
  'installDate',
  'saleDate',
  'email',
  'address',
  'agent',
  'source',
  'ref',
  'notes',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const REQUIRED_IMPORT_FIELDS: readonly ImportField[] = [
  'name',
  'status',
  'payout',
  'saleDate',
  'agent',
  'source',
];

/** File header to field. Order and letter case of headers do not matter. */
export type ColumnMapping = Record<string, ImportField>;

const HEADER_ALIASES: Readonly<Record<string, ImportField>> = {
  name: 'name',
  status: 'status',
  products: 'products',
  'pay status': 'payout',
  property: 'payout',
  'account number': 'accountNumber',
  'order number': 'orderNumber',
  phone: 'phone',
  'install date': 'installDate',
  'sale date': 'saleDate',
  email: 'email',
  address: 'address',
  agent: 'agent',
  source: 'source',
  ref: 'ref',
  notes: 'notes',
};

export function detectMapping(headers: readonly string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  for (const header of headers) {
    const field = HEADER_ALIASES[header.trim().toLowerCase()];
    if (field && !Object.values(mapping).includes(field)) mapping[header] = field;
  }
  return mapping;
}

export const missingColumns = (mapping: ColumnMapping): ImportField[] =>
  REQUIRED_IMPORT_FIELDS.filter((field) => !Object.values(mapping).includes(field));

export const REDACTED_NOTE = '[Removed: the note appeared to contain sign-in details]';

/** Finds notes such as "password: x" or "Name123@" that look like a customer's sign-in details. */
export const looksLikeCredentials = (note: string): boolean =>
  /\b(password|passcode|passwd|pwd|pin)\b\s*(?:is|[:=-])\s*\S/i.test(note) ||
  /(?:^|\s)(?=[^\s@]*[a-z])(?=[^\s@]*\d)[a-z0-9._-]{6,}@(?=\s|$)/i.test(note);

const portalLoginFromNote = (note: string): string | null =>
  (/\bOASYS login (.+?) but\b/i.exec(note) ?? /\bPDF named (.+?) as rep\b/i.exec(note))?.[1] ??
  null;

export interface ImportIssue {
  code: string;
  severity: 'info' | 'warning' | 'error';
  field: ImportField | null;
  message: string;
}

export interface ImportReferences {
  /** Agent code or alias, in upper case, to agent id. */
  agents: ReadonlyMap<string, string>;
  /** Source code in upper case, with spaces as underscores, to source id. */
  sources: ReadonlyMap<string, string>;
  /** Product alias in upper case to product code. */
  products: ReadonlyMap<string, string>;
}

export interface PlannedOrder {
  customer: CustomerName & { phone: string | null; email: string | null };
  address: (ParsedAddress & { rawText: string }) | null;
  account: { number: string; type: AccountType } | null;
  orderNumber: string | null;
  saleDate: IsoDate;
  installDate: IsoDate | null;
  service: ServiceStatus;
  commission: CommissionStatus;
  legacyPayout: string | null;
  isRenewal: boolean;
  refFlag: boolean | null;
  agentId: string;
  portalLogin: string | null;
  sourceId: string;
  productCodes: string[];
  note: string | null;
}

export interface RowPlan {
  order: PlannedOrder | null;
  issues: ImportIssue[];
  /** Uses a business meaning nobody has confirmed yet. */
  usesUnconfirmedPolicy: boolean;
}

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/** Turns one spreadsheet row into an order, or explains why it cannot. Never guesses a value. */
export function planImportRow(
  raw: Readonly<Record<string, string>>,
  mapping: ColumnMapping,
  references: ImportReferences,
  policy: BusinessPolicy,
): RowPlan {
  const values = new Map<ImportField, string>();
  for (const [header, field] of Object.entries(mapping))
    values.set(field, (raw[header] ?? '').trim());
  const get = (field: ImportField): string => values.get(field) ?? '';
  const issues: ImportIssue[] = [];
  const report = (
    severity: ImportIssue['severity'],
    code: string,
    field: ImportField | null,
    message: string,
  ) => {
    issues.push({ code, severity, field, message });
  };
  let usesUnconfirmedPolicy = false;

  const name = normalizeName(get('name'));
  if (!name.ok) report('error', 'NAME_BLANK', 'name', 'The name is blank.');

  const service = SERVICE_STATUSES.find((status) => status === get('status').toLowerCase());
  if (!service) report('error', 'STATUS_UNKNOWN', 'status', 'The status is not recognised.');

  const sale = parseBusinessDate(get('saleDate'));
  if (!sale.ok) report('error', 'SALE_DATE_INVALID', 'saleDate', 'The sale date is not a date.');
  let installDate: IsoDate | null = null;
  if (get('installDate') === '') {
    if (service === 'installed' || service === 'scheduled')
      report('warning', 'INSTALL_DATE_BLANK', 'installDate', 'The install date is blank.');
  } else {
    const install = parseBusinessDate(get('installDate'));
    if (!install.ok) {
      report('error', 'INSTALL_DATE_INVALID', 'installDate', 'The install date is not a date.');
    } else {
      installDate = install.value.date;
      if (install.value.timeStripped)
        report('info', 'TIME_REMOVED', 'installDate', 'A time was removed from the install date.');
      if (sale.ok && installDate < sale.value.date)
        report('error', 'INSTALL_BEFORE_SALE', 'installDate', 'The install is before the sale.');
    }
  }

  const agentId = references.agents.get(get('agent').toUpperCase());
  if (!agentId) report('error', 'AGENT_UNKNOWN', 'agent', 'The agent is not registered.');
  const sourceId = references.sources.get(get('source').toUpperCase().replace(/\s+/g, '_'));
  if (!sourceId) report('error', 'SOURCE_UNKNOWN', 'source', 'The lead source is not registered.');

  let orderNumber: string | null = null;
  let account: PlannedOrder['account'] = null;
  const identifier = classifyAccountNumber(get('accountNumber'), policy);
  switch (identifier.kind) {
    case 'blank':
      report('warning', 'ACCOUNT_BLANK', 'accountNumber', 'The account number is blank.');
      break;
    case 'order_number':
      orderNumber = identifier.number;
      report('warning', 'ACCOUNT_BLANK', 'accountNumber', 'This is an order number.');
      break;
    case 'account':
      account = { number: identifier.number, type: identifier.type };
      if (identifier.needsReview)
        report('warning', 'ACCOUNT_FORMAT', 'accountNumber', 'The account format is unusual.');
      break;
    case 'unresolved':
      if (identifier.reason === 'business_number') {
        usesUnconfirmedPolicy = true;
        report(
          'warning',
          'BUSINESS_NUMBER_UNCONFIRMED',
          'accountNumber',
          'A K number may be an order number or an account number. It was not saved.',
        );
      } else {
        report(
          'warning',
          'ACCOUNT_UNRECOGNISED',
          'accountNumber',
          identifier.reason === 'possible_phone'
            ? 'This looks like a phone number. It was not saved as an account.'
            : 'The account number is not recognised. It was not saved.',
        );
      }
  }
  if (values.has('orderNumber') && get('orderNumber') !== '') {
    if (isWirelineOrderNumber(get('orderNumber'))) orderNumber = get('orderNumber');
    else
      report(
        'warning',
        'ORDER_NUMBER_FORMAT',
        'orderNumber',
        'The order number must have 13 digits. It was not saved.',
      );
  }

  let phone: string | null = null;
  if (get('phone') !== '') {
    const parsed = normalizePhone(get('phone'));
    if (parsed.ok) phone = parsed.value;
    else report('warning', 'PHONE_INVALID', 'phone', 'The phone number is not valid.');
  }
  let email: string | null = null;
  if (get('email') !== '') {
    if (EMAIL.test(get('email'))) email = get('email').toLowerCase();
    else report('warning', 'EMAIL_INVALID', 'email', 'The email address is not valid.');
  }
  if (!phone && !email && (values.has('phone') || values.has('email')))
    report('warning', 'CONTACT_MISSING', 'phone', 'There is no phone number or email address.');

  const addressText = get('address');
  const address = addressText ? { ...parseAddress(addressText), rawText: addressText } : null;
  if (!address) report('warning', 'ADDRESS_BLANK', 'address', 'The address is blank.');
  else if (!address.province || !address.postalCode)
    report('warning', 'ADDRESS_INCOMPLETE', 'address', 'The province or postal code is missing.');

  const products = parseProducts(get('products'), references.products);
  if (products.codes.length === 0)
    report('warning', 'PRODUCT_BLANK', 'products', 'No known product is listed.');
  if (products.unknown.length > 0)
    report(
      'warning',
      'PRODUCT_UNKNOWN',
      'products',
      `Unknown product: ${products.unknown.join(', ')}.`,
    );

  let commission: CommissionStatus = 'not_due';
  let isRenewal = false;
  if (service) {
    const payout = mapLegacyPayout(get('payout'), service, policy);
    if (!payout.ok) {
      report(
        'warning',
        payout.error === 'blank' ? 'PAYOUT_BLANK' : 'PAYOUT_UNKNOWN',
        'payout',
        'The payout status needs to be set by hand.',
      );
    } else {
      commission = payout.value.commission;
      isRenewal = payout.value.isRenewal;
      if (!payout.value.confirmed) {
        usesUnconfirmedPolicy = true;
        report(
          'warning',
          'PAYOUT_UNCONFIRMED',
          'payout',
          `The meaning of "${get('payout')}" is not confirmed.`,
        );
      }
      if (payout.value.contradictsService)
        report(
          'warning',
          'STATUS_CONFLICT',
          'payout',
          `"${get('payout')}" does not fit an order that is ${service}.`,
        );
    }
  }

  let note = get('notes') || null;
  if (note && (note === REDACTED_NOTE || looksLikeCredentials(note))) {
    note = REDACTED_NOTE;
    report('warning', 'NOTE_CREDENTIALS', 'notes', 'Possible sign-in details were removed.');
  }
  if (note && /\bfraud\b/i.test(note))
    report('warning', 'NOTE_FRAUD', 'notes', 'The note mentions fraud.');
  if (note && /correct if wrong|confirm if|should be|not in dropdown/i.test(note))
    report('warning', 'NOTE_REVIEW', 'notes', 'The note asks for a check.');
  if (note && /(?<![$\d])00 activation credit/i.test(note))
    report('warning', 'NOTE_AMOUNT_LOST', 'notes', 'A dollar amount in the note is damaged.');
  if (note && /^\s*renewal\b/i.test(note)) isRenewal = true;

  const refText = get('ref').toLowerCase();
  const refFlag = refText === 'yes' ? true : refText === 'no' ? false : null;

  const blocked = issues.some((issue) => issue.severity === 'error');
  if (blocked || !name.ok || !service || !sale.ok || !agentId || !sourceId)
    return { order: null, issues, usesUnconfirmedPolicy };
  return {
    order: {
      customer: { ...name.value, phone, email },
      address,
      account,
      orderNumber,
      saleDate: sale.value.date,
      installDate,
      service,
      commission,
      legacyPayout: get('payout') || null,
      isRenewal,
      refFlag,
      agentId,
      portalLogin: note ? portalLoginFromNote(note) : null,
      sourceId,
      productCodes: products.codes,
      note,
    },
    issues,
    usesUnconfirmedPolicy,
  };
}
