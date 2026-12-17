import { looksLikeCredentials, REDACTED_NOTE } from '@crm/domain';
import { parse } from 'csv-parse/sync';
import { ApiError } from '../common/api-error.js';

export const MAX_ROWS = 5000;

export type RawRow = Record<string, string>;

/**
 * Reads a CSV export. Text that looks like a customer's sign-in details is removed here, before
 * anything is stored, so it never reaches the database.
 */
export function readCsv(content: Buffer): { headers: string[]; rows: RawRow[] } {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new ApiError('invalid_file', 'The file is not UTF-8 text.');
  }
  let records: string[][];
  try {
    records = parse(text, { bom: true, skip_empty_lines: true, to: MAX_ROWS + 2 });
  } catch {
    throw new ApiError('invalid_file', 'The file is not valid CSV.');
  }
  const [header, ...body] = records;
  const headers = (header ?? []).map((name) => name.trim());
  if (body.length === 0) throw new ApiError('invalid_file', 'The file has no rows.');
  if (body.length > MAX_ROWS) {
    throw new ApiError('invalid_file', `The file has more than ${MAX_ROWS} rows.`);
  }
  if (headers.includes('') || new Set(headers).size !== headers.length) {
    throw new ApiError('invalid_file', 'Every column needs a different name.');
  }
  const rows = body.map((cells) =>
    Object.fromEntries(
      headers.map((name, index) => {
        const value = (cells[index] ?? '').replaceAll('\u0000', '');
        const isEmail = name.toLowerCase() === 'email';
        return [name, !isEmail && looksLikeCredentials(value) ? REDACTED_NOTE : value];
      }),
    ),
  );
  return { headers, rows };
}
