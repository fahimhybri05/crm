import { MAX_STATEMENT_CELL, MAX_STATEMENT_COLUMNS, MAX_STATEMENT_ROWS } from '@crm/contracts';
import { looksLikeCredentials, REDACTED_NOTE } from '@crm/domain';
import { parse } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { ApiError } from '../common/api-error.js';

export interface StatementSheet {
  kind: 'xlsx' | 'csv';
  /** Every row from the first to the last filled one; rows[i] is sheet row i + 1. */
  rows: string[][];
}

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/**
 * Reads a commission statement: the first sheet of an .xlsx workbook, or a CSV file. Every cell
 * becomes text the way a person reads it, so amounts and account numbers are parsed by the domain
 * rules. Text that looks like sign-in details is removed before anything is stored.
 */
export async function readStatement(content: Buffer): Promise<StatementSheet> {
  const isXlsx = content.subarray(0, 4).equals(ZIP_MAGIC);
  const rows = isXlsx ? await readXlsx(content) : readCsvRows(content);
  while (rows.length > 0 && (rows.at(-1) ?? []).every((cell) => cell === '')) rows.pop();
  if (rows.length === 0) throw new ApiError('invalid_file', 'The file has no rows.');
  if (rows.length > MAX_STATEMENT_ROWS) {
    throw new ApiError('invalid_file', `The file has more than ${MAX_STATEMENT_ROWS} rows.`);
  }
  return { kind: isXlsx ? 'xlsx' : 'csv', rows: rows.map((row) => row.map(cleanCell)) };
}

/**
 * Reads the first tab of the workbook. The file is at most 10 MB and 5,000 rows, so the workbook is
 * loaded whole: the stream reader copies sheets that come before the shared strings into temporary
 * files, which would leave statement rows on disk, and it reads sheets in file order, not tab order.
 */
async function readXlsx(content: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(content as unknown as ArrayBuffer);
  } catch {
    throw new ApiError('invalid_file', 'The file is not a readable Excel workbook (.xlsx).');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new ApiError('invalid_file', 'The workbook has no sheet.');
  if (sheet.rowCount > MAX_STATEMENT_ROWS) {
    throw new ApiError('invalid_file', `The file has more than ${MAX_STATEMENT_ROWS} rows.`);
  }
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: string[] = [];
    const last = Math.min(row.cellCount, MAX_STATEMENT_COLUMNS);
    for (let column = 1; column <= last; column += 1)
      cells.push(cellText(row.getCell(column).value));
    rows[rowNumber - 1] = cells;
  });
  // eachRow skips rows that never existed in the file; they are blank.
  return Array.from(rows, (row) => row ?? []);
}

function readCsvRows(content: Buffer): string[][] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new ApiError('invalid_file', 'The file is neither an Excel workbook nor UTF-8 CSV text.');
  }
  try {
    const records: string[][] = parse(text, {
      bom: true,
      relax_column_count: true,
      to: MAX_STATEMENT_ROWS + 1,
    });
    return records.map((record) => record.slice(0, MAX_STATEMENT_COLUMNS));
  } catch {
    throw new ApiError('invalid_file', 'The file is not valid CSV.');
  }
}

/** A cell as a person reads it. Formulas count by their last result, never by their text. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return numberText(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('result' in value) {
    const result = value.result;
    if (result === undefined || (typeof result === 'object' && !(result instanceof Date)))
      return '';
    return cellText(result);
  }
  if ('text' in value && typeof value.text === 'string') return value.text;
  return '';
}

/** Whole numbers as they are, such as a 9-digit account; others rounded to cents. */
function numberText(value: number): string {
  if (!Number.isFinite(value)) return '';
  if (Number.isInteger(value)) return String(value);
  return (Math.round(value * 100) / 100).toFixed(2);
}

function cleanCell(value: string): string {
  const text = value.replaceAll('\u0000', '').trim().slice(0, MAX_STATEMENT_CELL);
  return looksLikeCredentials(text) ? REDACTED_NOTE : text;
}
