'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { useMemo } from 'react';
import type { Option } from '@/components/ui/field';
import { useApi } from './api';

const RARELY_CHANGES = { staleTime: 5 * 60_000 };

/** Choices for selects. Inactive records stay available for filters, but not for new orders. */
export function useReferenceOptions({ activeOnly = false } = {}) {
  const agents = useApi(api.reference.agents, {}, RARELY_CHANGES);
  const sources = useApi(api.reference.sources, {}, RARELY_CHANGES);
  const products = useApi(api.reference.products, {}, RARELY_CHANGES);
  return useMemo(() => {
    const pick = <T extends { id: string; active: boolean }>(
      items: T[] | undefined,
      name: (item: T) => string,
    ): Option[] =>
      (items ?? [])
        .filter((item) => item.active || !activeOnly)
        .map((item) => [item.id, name(item)] as const);
    return {
      agents: pick(agents.data?.items, (agent) => agent.displayName),
      sources: pick(sources.data?.items, (source) => source.name),
      products: pick(products.data?.items, (product) => product.name),
    };
  }, [activeOnly, agents.data, sources.data, products.data]);
}

/** People an order can be assigned to. Empty without the permission "orders.assign". */
export function useAssignableOptions(enabled: boolean): Option[] {
  const people = useApi(api.users.assignable, {}, { ...RARELY_CHANGES, enabled });
  return useMemo(
    () => (people.data?.items ?? []).map((person) => [person.id, person.name] as const),
    [people.data],
  );
}

export type OrderStatusItem = ResponseOf<typeof api.orderStatuses.list>['items'][number];

/** Configured order statuses, in their set order, with choices for selects. */
export function useOrderStatuses() {
  const { data } = useApi(api.orderStatuses.list, {}, RARELY_CHANGES);
  return useMemo(() => {
    const items: OrderStatusItem[] = data?.items ?? [];
    const options: Option[] = items.map((status) => [status.id, status.name] as const);
    return { items, options };
  }, [data]);
}
