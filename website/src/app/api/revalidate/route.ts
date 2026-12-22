import { timingSafeEqual } from 'node:crypto';
import { revalidatePath, revalidateTag } from 'next/cache';
import { CMS_TAG } from '@/lib/api';
import { revalidateSecret } from '@/lib/config';

const matches = (given: string | null, expected: string): boolean => {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Called by the CRM's worker after a page, plan or setting is saved. */
export async function POST(request: Request): Promise<Response> {
  if (!revalidateSecret || !matches(request.headers.get('x-revalidate-secret'), revalidateSecret)) {
    return Response.json({ refreshed: false }, { status: 401 });
  }
  revalidateTag(CMS_TAG, { expire: 0 });
  // Prices and settings show on every page, so the whole site is refreshed.
  revalidatePath('/', 'layout');
  return Response.json({ refreshed: true });
}
