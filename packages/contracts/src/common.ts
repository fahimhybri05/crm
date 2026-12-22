import {
  COMMISSION_STATUSES,
  ORDER_TYPES,
  PERMISSIONS,
  PROVINCES,
  SERVICE_STATUSES,
} from '@crm/domain';
import { z } from 'zod';

// A missing required field reads "Required", not zod's "Invalid input: expected string, received
// undefined", in API problems and in the admin forms alike.
z.config({
  customError: (issue) =>
    issue.code === 'invalid_type' && issue.input === undefined ? 'Required' : undefined,
});

export const id = z.uuid();
export const idParams = z.object({ id });
export const dateOnly = z.iso.date().describe('Business date, YYYY-MM-DD');
export const timestamp = z.iso.datetime().describe('UTC time, ISO 8601');
export const version = z.int().describe('Send this value in If-Match when changing the record');
export const serviceStatus = z.enum(SERVICE_STATUSES);
export const commissionStatus = z.enum(COMMISSION_STATUSES);
export const orderType = z.enum(ORDER_TYPES);
export const permission = z.enum(PERMISSIONS);
export const province = z.enum(PROVINCES, {
  error: (issue) =>
    issue.input === undefined ? 'Required' : 'Use a two-letter province code, such as BC',
});
export const cents = z.int().describe('Whole cents; null means the amount is unknown');
export const text = (max: number) => z.string().trim().min(1).max(max);

/** Query strings carry only text, so "true" and "false" are converted here. */
export const queryFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

export const pageQuery = z.object({
  cursor: z.string().max(500).optional().describe('nextCursor from the previous page'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const page = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    nextCursor: z.string().nullable().describe('null on the last page'),
  });

export const named = z.object({ id, code: z.string(), name: z.string() });
