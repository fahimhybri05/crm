import type { ParsedAddress } from './address.js';
import type { AgreementFields } from './agreements.js';

/** What the order holds now, in the terms a reading uses. */
export interface SavedOrderValues {
  customerName: string;
  accountNumber: string | null;
  orderNumber: string | null;
  phone: string | null;
  email: string | null;
  address: ParsedAddress | null;
  saleDate: string;
}

export const COMPARED_FIELDS = [
  'customerName',
  'accountNumber',
  'orderNumber',
  'phone',
  'email',
  'address',
  'saleDate',
] as const;
export type ComparedField = (typeof COMPARED_FIELDS)[number];

/** One field where a reading of the agreement and the saved order disagree. */
export interface ReadingDifference {
  field: ComparedField;
  read: string;
  saved: string | null;
}

const words = (value: string): string => value.trim().replace(/\s+/g, ' ').toLowerCase();
const digits = (value: string): string => value.replace(/\D/g, '');
/** Phone numbers compare on their last ten digits, so +1 and spacing do not count. */
const phoneKey = (value: string): string => digits(value).slice(-10);
const accountKey = (value: string): string => value.replace(/[\s-]/g, '').toUpperCase();
/** "Last, First" and "First Last" are the same name. */
const nameKey = (value: string): string =>
  words(value.replace(/,/g, ' ')).split(' ').filter(Boolean).sort().join(' ');

export function addressText(address: ParsedAddress | null): string | null {
  if (!address) return null;
  const text = [address.street, address.city, address.province, address.postalCode]
    .filter((part): part is string => Boolean(part))
    .join(', ');
  return text === '' ? null : text;
}

const addressKey = (value: string): string => words(value.replace(/[,.]/g, ' '));

const COMPARE: Record<ComparedField, (value: string) => string> = {
  customerName: nameKey,
  accountNumber: accountKey,
  orderNumber: accountKey,
  phone: phoneKey,
  email: words,
  address: addressKey,
  saleDate: (value) => value,
};

/**
 * Fields where a reading of the agreement disagrees with the order. A field the reading did not
 * find is never a difference: the parser never guesses, so a blank means "not read", not "empty".
 * The order is never changed from a reading; a person decides.
 */
export function compareReading(
  fields: AgreementFields,
  saved: SavedOrderValues,
): ReadingDifference[] {
  const read: Record<ComparedField, string | null> = {
    customerName: fields.customerName?.value ?? null,
    accountNumber: fields.accountNumber?.value ?? null,
    orderNumber: fields.orderNumber?.value ?? null,
    phone: fields.phone?.value ?? null,
    email: fields.email?.value ?? null,
    address: addressText(fields.serviceAddress?.value ?? null),
    saleDate: fields.saleDate?.value ?? null,
  };
  const current: Record<ComparedField, string | null> = {
    ...saved,
    address: addressText(saved.address),
  };
  return COMPARED_FIELDS.flatMap((field): ReadingDifference[] => {
    const value = read[field];
    if (value === null) return [];
    const savedValue = current[field];
    const key = COMPARE[field];
    return savedValue !== null && key(value) === key(savedValue)
      ? []
      : [{ field, read: value, saved: savedValue }];
  });
}
