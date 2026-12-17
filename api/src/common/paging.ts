import { ApiError } from './api-error.js';

/** Cursors hold the sort value and id of the last row, so pages stay stable while rows change. */
export function encodeCursor(value: string, id: string): string {
  return Buffer.from(JSON.stringify([value, id])).toString('base64url');
}

export function decodeCursor(cursor: string): [value: string, id: string] {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      /^[0-9a-f-]{36}$/.test(parsed[1])
    ) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    // Reported below, like every other malformed cursor.
  }
  throw new ApiError('validation_failed', 'The cursor is not valid.');
}

/** Filter for lists sorted by id, newest first. UUIDv7 ids sort by creation time. */
export const afterId = (cursor: string | undefined): { id?: { lt: string } } =>
  cursor ? { id: { lt: decodeCursor(cursor)[1] } } : {};

/** Splits limit + 1 fetched rows into a page and its next cursor. */
export function toPage<Row extends { id: string }, Item>(
  rows: Row[],
  limit: number,
  map: (row: Row) => Item,
  sortValue: (row: Row) => string = () => '',
): { items: Item[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items: items.map(map),
    nextCursor: rows.length > limit && last ? encodeCursor(sortValue(last), last.id) : null,
  };
}
