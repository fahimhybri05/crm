import type { BusinessPolicy } from './policy.js';

export type AccountType = 'wireline' | 'business' | 'ban_5g' | 'other';

export type IdentifierClass =
  | { kind: 'account'; type: AccountType; number: string; needsReview: boolean }
  | { kind: 'order_number'; number: string }
  | { kind: 'unresolved'; value: string; reason: 'business_number' | 'possible_phone' | 'format' }
  | { kind: 'blank' };

/** Decides what a value in an "account number" field is. Unresolved values are never saved as accounts. */
export function classifyAccountNumber(input: string, policy: BusinessPolicy): IdentifierClass {
  const value = input.trim().toUpperCase();
  if (value === '') return { kind: 'blank' };
  if (/^099-\d{4}-\d{4}$/.test(value)) {
    return { kind: 'account', type: 'wireline', number: value, needsReview: false };
  }
  if (/^\d{9}$/.test(value)) {
    return { kind: 'account', type: 'ban_5g', number: value, needsReview: false };
  }
  if (/^K\d{7}$/.test(value)) {
    switch (policy.businessNumberMeaning) {
      case 'order_number':
        return { kind: 'order_number', number: value };
      case 'account_number':
        return { kind: 'account', type: 'business', number: value, needsReview: false };
      case 'unconfirmed':
        return { kind: 'unresolved', value, reason: 'business_number' };
    }
  }
  if (/^\d{3}-\d{4}-\d{4}$/.test(value)) {
    return { kind: 'account', type: 'other', number: value, needsReview: true };
  }
  if (/^\d{10}$/.test(value)) return { kind: 'unresolved', value, reason: 'possible_phone' };
  return { kind: 'unresolved', value, reason: 'format' };
}

export const isWirelineOrderNumber = (value: string): boolean => /^\d{13}$/.test(value);

/**
 * A wireline order number (13 digits), or a business portal number (K and 7 digits) once the
 * business rules say such a number is an order number.
 */
export const isOrderNumber = (value: string, policy: BusinessPolicy): boolean =>
  isWirelineOrderNumber(value) ||
  (/^K\d{7}$/.test(value) && policy.businessNumberMeaning === 'order_number');
