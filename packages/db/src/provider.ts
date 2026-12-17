export type DatabaseProvider = 'postgresql' | 'mysql';

/** DATABASE_URL alone decides which database a deployment uses. */
export function databaseProvider(url: string): DatabaseProvider {
  const scheme = /^([a-z]+):\/\//i.exec(url)?.[1]?.toLowerCase();
  switch (scheme) {
    case 'postgres':
    case 'postgresql':
      return 'postgresql';
    case 'mysql':
      return 'mysql';
    default:
      throw new Error('DATABASE_URL must start with postgresql:// or mysql://');
  }
}
