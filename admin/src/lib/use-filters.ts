'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';

/** Keeps filters in the address, so a filtered list can be shared. Never use it for names. */
export function useFilters<K extends string>(names: readonly K[]) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const values = useMemo(
    () =>
      Object.fromEntries(
        names.flatMap((name) => {
          const value = search.get(name);
          return value ? [[name, value]] : [];
        }),
      ) as Partial<Record<K, string>>,
    [names, search],
  );
  const set = useCallback(
    (change: Partial<Record<K, string>>) => {
      const next = new URLSearchParams(search);
      for (const [name, value] of Object.entries<string | undefined>(change)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      router.replace(next.size > 0 ? `${pathname}?${next}` : pathname, { scroll: false });
    },
    [pathname, router, search],
  );
  return { values, set };
}

/** Pages through a cursor list. A change of filters starts again at the first page. */
export function usePages(filterKey: string) {
  const [state, setState] = useState<{ key: string; cursors: string[] }>({
    key: filterKey,
    cursors: [],
  });
  const cursors = state.key === filterKey ? state.cursors : [];
  return {
    cursor: cursors.at(-1),
    number: cursors.length + 1,
    next: (cursor: string) => setState({ key: filterKey, cursors: [...cursors, cursor] }),
    previous: () => setState({ key: filterKey, cursors: cursors.slice(0, -1) }),
  };
}
export type Pages = ReturnType<typeof usePages>;
