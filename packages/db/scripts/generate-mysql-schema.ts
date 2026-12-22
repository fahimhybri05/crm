import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SOURCE = new URL('../prisma/postgresql/schema.prisma', import.meta.url);
const TARGET = new URL('../prisma/mysql/schema.prisma', import.meta.url);

const REPLACEMENTS: readonly (readonly [RegExp, string])[] = [
  [
    /^\/\/ The only schema to edit.*$/m,
    '// Generated from ../postgresql/schema.prisma. Do not edit.',
  ],
  [/generated\/postgresql/, 'generated/mysql'],
  [/provider = "postgresql"/, 'provider = "mysql"'],
  [/^\s*previewFeatures.*\n/m, ''],
  [/@db\.Uuid/g, '@db.Char(36)'],
  [/@db\.Timestamptz\(3\)/g, '@db.DateTime(3)'],
  [/@db\.Inet/g, '@db.VarChar(45)'],
  // MySQL TEXT holds 64 KB; a column marked this way can hold more (extracted agreement text).
  [/@db\.Text(\s*)\/\/ mysql: LongText/g, '@db.LongText$1// mysql: LongText'],
  // MySQL refuses a CHECK on a column whose foreign key cascades updates.
  [/onDelete: Restrict/g, 'onDelete: Restrict, onUpdate: Restrict'],
  // MySQL has no partial indexes. The migration adds equivalent unique expression indexes.
  [/^\s*@@unique\(.*where: raw\(.*\n/gm, ''],
  [/, where: raw\("[^"]*"\)/g, ''],
];

export const toMysqlSchema = (source: string): string => {
  const result = REPLACEMENTS.reduce((text, [from, to]) => text.replace(from, to), source);
  if (/where: raw|Uuid|Timestamptz|Inet|postgresql"/.test(result.replace(/^\/\/.*$/gm, ''))) {
    throw new Error('The schema uses a PostgreSQL feature that has no MySQL translation yet');
  }
  return result;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(TARGET, toMysqlSchema(readFileSync(SOURCE, 'utf8')));
}
