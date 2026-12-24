import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** How a column is written: a business date (`YYYY-MM-DD`), a number, dollars, a rate 0 to 1, or text. */
export type XlsxKind = 'date' | 'number' | 'money' | 'rate' | 'text';

const NUMBER_FORMATS: Readonly<Record<XlsxKind, string | undefined>> = {
  date: 'yyyy-mm-dd',
  number: '0',
  money: '#,##0.00',
  rate: '0.00%',
  text: undefined,
};

/**
 * Workbook written row by row, one sheet after another, so a large export never holds every cell
 * twice. Text is always written as a text cell, never as a formula, so a value such as "=1+1" stays text.
 */
export class XlsxWriter {
  private readonly chunks: Buffer[] = [];
  private readonly workbook: ExcelJS.stream.xlsx.WorkbookWriter;
  private sheet!: ExcelJS.Worksheet;
  private columns!: readonly { header: string; kind: XlsxKind }[];

  constructor(name: string, columns: readonly { header: string; kind: XlsxKind }[]) {
    const stream = new PassThrough();
    stream.on('data', (chunk: Buffer) => this.chunks.push(chunk));
    this.workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream,
      useStyles: true,
      useSharedStrings: false,
    });
    this.startSheet(name, columns);
  }

  /** Finishes the current sheet and starts another; rows added next go to the new one. */
  addSheet(name: string, columns: readonly { header: string; kind: XlsxKind }[]): void {
    this.sheet.commit();
    this.startSheet(name, columns);
  }

  private startSheet(name: string, columns: readonly { header: string; kind: XlsxKind }[]): void {
    this.columns = columns;
    this.sheet = this.workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    this.sheet.columns = columns.map((column) => ({
      header: column.header,
      width: Math.max(12, column.header.length + 2),
      style: NUMBER_FORMATS[column.kind] ? { numFmt: NUMBER_FORMATS[column.kind] } : {},
    }));
    this.sheet.getRow(1).font = { bold: true };
    this.sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
    this.sheet.getRow(1).commit();
  }

  add(values: readonly unknown[]): void {
    this.sheet
      .addRow(values.map((value, index) => cell(value, this.columns[index]?.kind)))
      .commit();
  }

  async finish(): Promise<Buffer> {
    await this.workbook.commit();
    return Buffer.concat(this.chunks);
  }
}

function cell(value: unknown, kind: XlsxKind = 'text'): ExcelJS.CellValue {
  if (value === null || value === undefined || value === '') return null;
  if (kind === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // A business date has no time zone; midnight UTC shows the same day in any spreadsheet.
    return new Date(`${value}T00:00:00Z`);
  }
  if ((kind === 'number' || kind === 'money' || kind === 'rate') && typeof value === 'number') {
    return value;
  }
  // A plain string is always a string cell: exceljs writes a formula only from { formula }.
  return typeof value === 'string' ? value : JSON.stringify(value);
}
