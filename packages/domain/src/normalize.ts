import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { err, ok, type Result } from './result.js';

const COMPANY = /\b(INC|LTD|CORP|LIMITED|INCORPORATED|CORPORATION)\b/i;

const collapse = (value: string): string => value.replace(/\s+/g, ' ').trim();

export function normalizePhone(input: string): Result<string, 'invalid_phone'> {
  if (/[a-z]/i.test(input)) return err('invalid_phone');
  const phone = parsePhoneNumberFromString(input, 'CA');
  return phone?.isValid() ? ok(phone.number) : err('invalid_phone');
}

export type CustomerName =
  | { type: 'person'; firstName: string | null; lastName: string }
  | { type: 'business'; legalName: string };

export function normalizeName(input: string): Result<CustomerName, 'blank_name'> {
  const name = collapse(input)
    .replace(/(?:\s*\(\d+\)|\s*\.)+$/, '')
    .trim();
  if (name === '') return err('blank_name');
  if (COMPANY.test(name)) return ok({ type: 'business', legalName: name });
  const comma = name.indexOf(',');
  if (comma === -1) {
    const space = name.lastIndexOf(' ');
    return ok({
      type: 'person',
      firstName: space === -1 ? null : name.slice(0, space),
      lastName: name.slice(space + 1),
    });
  }
  const lastName = name.slice(0, comma).trim();
  const firstName = name.slice(comma + 1).trim();
  if (lastName === '') return err('blank_name');
  return ok({ type: 'person', firstName: firstName || null, lastName });
}

export interface ProductTokens {
  codes: string[];
  unknown: string[];
}

/** Aliases come from the product_aliases table, keyed in upper case. */
export function parseProducts(input: string, aliases: ReadonlyMap<string, string>): ProductTokens {
  const codes = new Set<string>();
  const unknown: string[] = [];
  for (const token of input.split(',').map(collapse).filter(Boolean)) {
    const code = aliases.get(token.toUpperCase());
    if (code) codes.add(code);
    else unknown.push(token);
  }
  return { codes: [...codes], unknown };
}
