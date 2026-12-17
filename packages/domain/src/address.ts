export const PROVINCES = [
  'AB',
  'BC',
  'MB',
  'NB',
  'NL',
  'NS',
  'NT',
  'NU',
  'ON',
  'PE',
  'QC',
  'SK',
  'YT',
] as const;

export interface ParsedAddress {
  street: string | null;
  city: string | null;
  province: string | null;
  postalCode: string | null;
}

const titleCase = (value: string): string =>
  value.toLowerCase().replace(/(^|[\s\-/])(\p{L})/gu, (_, lead: string, letter: string) => {
    return lead + letter.toUpperCase();
  });

/**
 * Splits "street, city, AB, T2T 2T2". Many source rows have no comma between street and city; the
 * city then stays null, because guessing the split would invent data.
 */
export function parseAddress(input: string): ParsedAddress {
  let rest = input.replace(/\s+/g, ' ').trim();
  const postal = /\b([ABCEGHJ-NPRSTVXY]\d[A-Z]) ?(\d[A-Z]\d)\b\s*(?:,?\s*canada)?\s*$/i.exec(rest);
  const postalCode = postal ? `${postal[1]} ${postal[2]}`.toUpperCase() : null;
  if (postal) rest = rest.slice(0, postal.index).replace(/[\s,]+$/, '');
  const tail = new RegExp(`(?:^|[\\s,])(${PROVINCES.join('|')})$`, 'i').exec(rest);
  const province = tail?.[1]?.toUpperCase() ?? null;
  if (tail) rest = rest.slice(0, tail.index).replace(/[\s,]+$/, '');
  const comma = rest.lastIndexOf(',');
  const street = (comma === -1 ? rest : rest.slice(0, comma)).trim();
  const city = comma === -1 ? '' : rest.slice(comma + 1).trim();
  return {
    street: street ? titleCase(street) : null,
    city: city ? titleCase(city) : null,
    province,
    postalCode,
  };
}
