import { parseAddress, type ParsedAddress } from './address.js';
import type { IsoDate } from './dates.js';
import { normalizePhone } from './normalize.js';
import { err, ok, type Result } from './result.js';

/**
 * Agreement PDFs (spec §6): finding the PDF in an uploaded file, and reading an agreement's fields
 * from its text. Pure: the API runs pdftotext or OCR and passes the text in.
 */

/** Acrobat accepts a header anywhere in the first 1024 bytes; so do we. */
const HEADER_WINDOW = 1024;
const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const PDF_END = [0x25, 0x25, 0x45, 0x4f, 0x46]; // %%EOF

export type PdfProblem = 'not_pdf' | 'encrypted' | 'active_content';

export interface PdfSpan {
  start: number;
  end: number;
}

function indexOf(bytes: Uint8Array, needle: readonly number[], from: number, to: number): number {
  outer: for (let i = from; i <= to - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function lastIndexOf(bytes: Uint8Array, needle: readonly number[]): number {
  outer: for (let i = bytes.length - needle.length; i >= 0; i -= 1) {
    for (let j = 0; j < needle.length; j += 1) if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const latin1 = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return text;
};

/**
 * Where the PDF is in an uploaded file. Agreements saved from the provider's portal carry blank
 * lines before the PDF and the portal's HTML page after it; the PDF runs from its header to its
 * last end marker. Refuses encrypted PDFs and PDFs with scripts or launch actions.
 */
export function findPdf(bytes: Uint8Array): Result<PdfSpan, PdfProblem> {
  const start = indexOf(bytes, PDF_HEADER, 0, Math.min(bytes.length, HEADER_WINDOW));
  const endMarker = lastIndexOf(bytes, PDF_END);
  if (start < 0 || endMarker < start) return err('not_pdf');
  let end = endMarker + PDF_END.length;
  while (end < bytes.length && (bytes[end] === 0x0d || bytes[end] === 0x0a)) end += 1;
  const body = latin1(bytes.subarray(start, end));
  if (/\/Encrypt\b/.test(body)) return err('encrypted');
  if (/\/(JavaScript|JS|Launch|EmbeddedFile)\b/.test(body)) return err('active_content');
  return ok({ start, end });
}

/** How sure the parser is: high when found at its anchor, low when found by a loose pattern. */
export type Confidence = 'high' | 'low';
export type FieldSource = 'pdf' | 'filename';

export interface Field<T> {
  value: T;
  confidence: Confidence;
  source: FieldSource;
}

export type AgreementTemplate = 'rogers_cis' | 'oasys_confirmation' | 'unknown';

/** A priced line of the agreement: a service, a promotion on it, or equipment. */
export interface ServiceLine {
  section: string;
  kind: 'service' | 'promotion' | 'equipment';
  text: string;
  amountCents: number;
}

export interface AgreementFields {
  template: AgreementTemplate;
  /** The provider's own id of the document, such as a Docusign envelope id. */
  reference: string | null;
  customerName: Field<string> | null;
  accountNumber: Field<string> | null;
  orderNumber: Field<string> | null;
  phone: Field<string> | null;
  email: Field<string> | null;
  serviceAddress: Field<ParsedAddress> | null;
  saleDate: Field<IsoDate> | null;
  monthlyCents: Field<number> | null;
  /** Business or residential, when the document says so. */
  orderType: Field<AgreementOrderType> | null;
  /** The provider portal login the sale was entered under (rule R8 compares it with the agent). */
  portalLogin: Field<string> | null;
  services: ServiceLine[];
  warnings: string[];
}

export type AgreementOrderType = 'residential' | 'business';

export interface AgreementParser {
  template: Exclude<AgreementTemplate, 'unknown'>;
  supports(text: string): boolean;
  parse(text: string): AgreementFields;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** "11 December 2026" or "December 14, 2026" as a business date; null if it is not a real date. */
export function parseWrittenDate(input: string): IsoDate | null {
  const text = input.trim().toLowerCase();
  const dayFirst = /^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/.exec(text);
  const monthFirst = /^([a-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  const [day, name, year] = dayFirst
    ? [dayFirst[1], dayFirst[2], dayFirst[3]]
    : monthFirst
      ? [monthFirst[2], monthFirst[1], monthFirst[3]]
      : [];
  if (!day || !name || !year) return null;
  const month = MONTHS.indexOf(name) + 1;
  if (month === 0) return null;
  const iso = `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** "$1,234.50" or "-$60.00" in cents. */
export function parseMoney(input: string): number | null {
  const match = /^(-)?\$(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{2}))?$/.exec(input.trim());
  if (!match?.[2]) return null;
  const cents = Number(match[2].replace(/,/g, '')) * 100 + Number(match[3] ?? 0);
  return match[1] ? -cents : cents;
}

const field = <T>(value: T, confidence: Confidence = 'high'): Field<T> => ({
  value,
  confidence,
  source: 'pdf',
});

const labelled = (text: string, label: string): string | null => {
  const match = new RegExp(`^[ \\t]*${label}:[ \\t]*(.+?)[ \\t]*$`, 'm').exec(text);
  return match?.[1] ?? null;
};

const ACCOUNT = /^\d{3}-\d{4}-\d{4}$/;
const MAX_SERVICE_TEXT = 300;
const WRAP_WIDTH = 85;
const PRICED = /^(\S.*?)\s{2,}(-?\$[\d,]+\.\d{2})\s*$/;

/**
 * Rogers (formerly Shaw) "Critical Information Summary", signed through Docusign. Digital, with a
 * text layer. The summary on page 1 holds every field; the agreement repeats it later.
 */
export const rogersCisParser: AgreementParser = {
  template: 'rogers_cis',
  supports: (text) =>
    /CRITICAL INFORMATION SUMMARY/.test(text) && /^\s*Account Number:/m.test(text),
  parse(text) {
    const warnings: string[] = [];
    const name = labelled(text, 'Name');
    const account = labelled(text, 'Account Number');
    const address = labelled(text, 'Service Address');
    const asOf = /^\s*Plan Details for .+?, current as of (.+?)\s*$/m.exec(text)?.[1];
    const saleDate = asOf ? parseWrittenDate(asOf) : null;
    const minimum = labelled(text.replace(/[ \t]{2,}(?=-?\$)/g, ': '), 'Minimum Monthly Charges');
    const monthly = minimum ? parseMoney(minimum) : null;
    if (account && !ACCOUNT.test(account)) warnings.push('The account number has an unusual form');
    const services = cisServices(text);
    const total = services.reduce((sum, line) => sum + line.amountCents, 0);
    // The priced lines add up to the minimum monthly charges; if not, a line was missed or misread.
    if (monthly !== null && total !== monthly) {
      warnings.push('The service lines do not add up to the monthly charges');
    }
    return {
      template: 'rogers_cis',
      reference: /Docusign Envelope ID:\s*([0-9A-F-]{36})/i.exec(text)?.[1] ?? null,
      customerName: name ? field(name) : null,
      accountNumber: account ? field(account, ACCOUNT.test(account) ? 'high' : 'low') : null,
      orderNumber: null,
      phone: null,
      email: null,
      serviceAddress: address ? addressField(address) : null,
      saleDate: saleDate ? field(saleDate) : null,
      monthlyCents: monthly === null ? null : field(monthly),
      orderType: null,
      portalLogin: null,
      services,
      warnings,
    };
  },
};

function addressField(input: string): Field<ParsedAddress> {
  const parsed = parseAddress(input);
  const complete = parsed.street && parsed.city && parsed.province && parsed.postalCode;
  return field(parsed, complete ? 'high' : 'low');
}

/**
 * The priced lines of the summary. Each section, such as "Internet (Services provided ...)",
 * starts with its service; indented lines below it are its promotions; lines after a blank line
 * are equipment. Term services come first, then the cancellation fee paragraph, then any
 * month-to-month services (such as a streaming add-on). The monthly summary ends at the one-time
 * charges or at the end of its page. A long description wraps onto unpriced lines right below it.
 */
function cisServices(text: string): ServiceLine[] {
  const lines: ServiceLine[] = [];
  let section: string | null = null;
  let afterBlank = false;
  let seenService = false;
  // The line a wrapped description continues, until a blank line or a new priced line.
  let wrapping: ServiceLine | null = null;
  let wrapped = 0;
  for (const raw of text.split('\n')) {
    if (lines.length > 0 && (raw.includes('\f') || /^\s*One-Time Fees/.test(raw))) break;
    if (/^\s*An Early Cancellation Fee/.test(raw)) {
      section = null;
      wrapping = null;
      continue;
    }
    const heading = /^\s*([A-Za-z][A-Za-z &]*?) \(Services provided (?:for|on)\b/.exec(raw);
    if (heading?.[1]) {
      section = heading[1];
      afterBlank = false;
      seenService = false;
      wrapping = null;
      continue;
    }
    if (!section) continue;
    if (raw.trim() === '') {
      afterBlank = seenService;
      wrapping = null;
      continue;
    }
    const priced = PRICED.exec(raw.trim());
    const amount = priced?.[2] ? parseMoney(priced[2]) : null;
    if (!priced?.[1] || amount === null) {
      // A description wraps within its column, at most twice; fine print runs the full width.
      const line = raw.trim();
      if (wrapping && wrapped < 2 && line.length <= WRAP_WIDTH) {
        wrapping.text = `${wrapping.text} ${line}`.slice(0, MAX_SERVICE_TEXT);
        wrapped += 1;
      } else {
        wrapping = null;
      }
      continue;
    }
    const indented = /^\s{10,}/.test(raw) && seenService && !afterBlank;
    const kind = !seenService ? 'service' : indented ? 'promotion' : 'equipment';
    seenService = true;
    wrapping = { section, kind, text: priced[1].trim(), amountCents: amount };
    wrapped = 0;
    lines.push(wrapping);
  }
  return lines;
}

const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const POSTAL = /\b[ABCEGHJ-NPRSTVXY]\d[A-Z] ?\d[A-Z]\d\b/i;

/**
 * Any other document: only what a pattern finds without an anchor, always at low confidence.
 * The provider's own phone numbers (1-888, 1-800 and the like) are left out.
 */
export function parseUnknown(text: string): AgreementFields {
  const email = EMAIL.exec(text)?.[0] ?? null;
  const phone = [...text.matchAll(PHONE)]
    .map((match) => match[0])
    .filter((value) => !/^(?:\+?1[\s.-]?)?\(?8(?:00|33|44|55|66|77|88)\b/.test(value))
    .map((value) => normalizePhone(value))
    .find((result) => result.ok);
  const postal = POSTAL.exec(text)?.[0];
  return {
    template: 'unknown',
    reference: null,
    customerName: null,
    accountNumber: null,
    orderNumber: null,
    phone: phone?.ok ? field(phone.value, 'low') : null,
    email: email ? field(email.toLowerCase(), 'low') : null,
    serviceAddress: postal
      ? field({ street: null, city: null, province: null, postalCode: postal }, 'low')
      : null,
    saleDate: null,
    monthlyCents: null,
    orderType: null,
    portalLogin: null,
    services: [],
    warnings: ['The document is not a known agreement. Check every field.'],
  };
}

const OASYS_ORDER = /\bOrder (K\d{7}) has been successfully\b/;
const OASYS_ROW =
  /^\s*(Business|Residential|Consumer)\s{2,}(K\d{7})\s{2,}([A-Z][a-z]+\s+\d{1,2},?\s+\d{4})\b/m;
const OASYS_LOGIN = /Welcome:\s*[^()\n]{1,80}\(\s*([^()\s]{3,120}@[^()\s]{1,120})\s*\)/;
const QUANTITY = /\s{2,}\d{1,3}$/;

/**
 * The order confirmation page of the provider's dealer portal (OASYS), saved as a PDF from the
 * browser. Usually a scan, read by OCR. It carries the order number, type and date, the portal
 * login and the monthly fees; the customer's name and phone come only from the file name.
 */
export const oasysConfirmationParser: AgreementParser = {
  template: 'oasys_confirmation',
  supports: (text) => OASYS_ORDER.test(text) && /\bOrder Type\b/.test(text),
  parse(text) {
    const warnings: string[] = [];
    const sentence = OASYS_ORDER.exec(text)?.[1] ?? null;
    const row = OASYS_ROW.exec(text);
    const columnNumber = row?.[2] ?? null;
    // OCR can misread a digit: the number is trusted only where both places on the page agree.
    const orderNumber = sentence ?? columnNumber;
    const agree = sentence !== null && sentence === columnNumber;
    if (orderNumber && !agree) warnings.push('The order number could not be checked twice');
    const saleDate = row?.[3] ? parseWrittenDate(row[3]) : null;
    const type = row?.[1];
    const login = OASYS_LOGIN.exec(text)?.[1]?.toLowerCase() ?? null;
    const { services, monthly } = oasysFees(text);
    const total = services.reduce((sum, line) => sum + line.amountCents, 0);
    if (monthly === null) warnings.push('The monthly subtotal was not found');
    else if (total !== monthly)
      warnings.push('The service lines do not add up to the monthly charges');
    return {
      template: 'oasys_confirmation',
      reference: orderNumber,
      customerName: null,
      accountNumber: null,
      orderNumber: orderNumber ? field(orderNumber, agree ? 'high' : 'low') : null,
      phone: null,
      email: null,
      serviceAddress: null,
      saleDate: saleDate ? field(saleDate) : null,
      monthlyCents: monthly === null ? null : field(monthly),
      orderType: type ? field(type === 'Business' ? 'business' : 'residential') : null,
      portalLogin: login ? field(login) : null,
      services,
      warnings,
    };
  },
};

/**
 * The "MONTHLY FEES" block: each unpriced line names a section, such as "Business Internet"; its
 * first priced line is the service, negative lines (offer codes like "CDY:") are promotions and
 * the rest is equipment. The block ends at its subtotal, which is the monthly charge.
 */
function oasysFees(text: string): { services: ServiceLine[]; monthly: number | null } {
  const services: ServiceLine[] = [];
  let inFees = false;
  let section: string | null = null;
  let seenService = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (/^MONTHLY FEES$/i.test(line)) {
      inFees = true;
      continue;
    }
    if (!inFees || line === '') continue;
    const subtotal = /^Sub ?Total for Monthly Fees\s+(-?\$[\d,]+\.\d{2})$/i.exec(line);
    if (subtotal?.[1]) return { services, monthly: parseMoney(subtotal[1]) };
    if (/^(Installation Option|PROMO|One[- ]Time)/i.test(line)) break;
    const priced = PRICED.exec(line);
    const amount = priced?.[2] ? parseMoney(priced[2]) : null;
    if (!priced?.[1] || amount === null) {
      if (line.length <= WRAP_WIDTH && !/\$/.test(line)) {
        section = line;
        seenService = false;
      }
      continue;
    }
    if (!section) continue;
    const kind = !seenService ? 'service' : amount < 0 ? 'promotion' : 'equipment';
    seenService = true;
    const description = priced[1]
      .replace(QUANTITY, '')
      .replace(/[.\s]+$/, '')
      .trim();
    services.push({ section, kind, text: description, amountCents: amount });
  }
  return { services, monthly: null };
}

export const AGREEMENT_PARSERS: readonly AgreementParser[] = [
  rogersCisParser,
  oasysConfirmationParser,
];

/** Reads an agreement with the first parser that recognises it, else the generic patterns. */
export function parseAgreement(
  text: string,
  parsers: readonly AgreementParser[] = AGREEMENT_PARSERS,
): AgreementFields {
  const bounded = boundText(text);
  const parser = parsers.find((candidate) => candidate.supports(bounded));
  return parser ? parser.parse(bounded) : parseUnknown(bounded);
}

/** No line of an agreement is longer than this; longer ones are cut. */
export const MAX_AGREEMENT_LINE = 500;

/**
 * Text from an uploaded file is untrusted: a crafted PDF can yield a megabyte-long line or run of
 * blank lines, on which the parsers' patterns take quadratic time and would stall the worker.
 * Lines are cut to `MAX_AGREEMENT_LINE` and runs of blank lines become one, which keeps every
 * whitespace run short without changing what a real agreement reads as.
 */
export function boundText(text: string): string {
  const out: string[] = [];
  let blank = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.length > MAX_AGREEMENT_LINE ? raw.slice(0, MAX_AGREEMENT_LINE) : raw;
    // A form feed marks a new page; parsers read it, so it is never merged away.
    const page = line.includes('\f');
    const isBlank = line.trim() === '' && !page;
    if (isBlank && blank) continue;
    blank = isBlank;
    out.push(isBlank ? '' : line);
  }
  return out.join('\n');
}

export interface FileNameHint {
  name: string | null;
  phone: string | null;
}

/**
 * Agreements are often saved as "First Last-4165551234.pdf" or "First Last 416 555 1234.pdf".
 * Offered as suggestions marked "from filename", never accepted silently (spec §6.3 rule 5).
 */
export function fileNameHint(fileName: string): FileNameHint {
  const base = fileName.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ');
  const digits = /(\d[\d\s().-]{8,}\d)\s*$/.exec(base);
  const phone = digits?.[1] ? normalizePhone(digits[1]) : null;
  const rest = (digits ? base.slice(0, digits.index) : base).replace(/[\s-]+$/, '').trim();
  // At least a first and a last name: a single word such as "scan" is not a customer's name.
  const name = /^[\p{L}][\p{L}'.-]*(\s+[\p{L}][\p{L}'.-]*)+$/u.test(rest)
    ? rest.replace(/\s+/g, ' ')
    : null;
  return { name, phone: phone?.ok ? phone.value : null };
}

/** Fields worth checking: missing or low confidence. Required ones follow spec §6.5. */
export function needsReview(fields: AgreementFields): boolean {
  if (fields.template === 'unknown') return true;
  const identifier = fields.accountNumber ?? fields.orderNumber;
  const required = [fields.customerName, identifier, fields.saleDate];
  if (required.some((item) => item === null || item.confidence === 'low')) return true;
  if (!fields.services.some((line) => line.kind === 'service')) return true;
  return fields.warnings.length > 0;
}

/** Raise when a parser change would read the same file differently, so runs can be compared. */
export const AGREEMENT_PARSER_VERSION = 3;

/**
 * The key a service line is remembered by in `product_aliases`: upper case, single spaces, without
 * a trailing price or parenthesised plan code. "Internet 1 Gig (WBAB) $85.00" becomes "INTERNET 1 GIG".
 */
export function serviceLineKey(text: string): string {
  return text
    .replace(/\s*-?\$\s?\d[\d,]*(\.\d{2})?\s*$/, '')
    .replace(/\s*\([A-Z0-9]{2,10}\)\s*$/i, '')
    .replace(/[,;:.]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 191);
}

export interface ProductSuggestion {
  key: string;
  text: string;
  productId: string | null;
}

/**
 * Suggests a product for each service line from the remembered aliases. A line without a match
 * stays empty for the reviewer to choose; the parser never guesses a product.
 */
export function suggestProducts(
  services: readonly ServiceLine[],
  aliases: ReadonlyMap<string, string>,
): ProductSuggestion[] {
  const seen = new Set<string>();
  return services.flatMap((line) => {
    // Free inclusions (such as "Free Channels" at $0.00) are not products that were sold.
    if (line.kind !== 'service' || line.amountCents === 0) return [];
    const key = serviceLineKey(line.text);
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [{ key, text: line.text, productId: aliases.get(key) ?? null }];
  });
}
