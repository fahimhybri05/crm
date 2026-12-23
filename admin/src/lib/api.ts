import {
  problemSchema,
  toHttpRequest,
  type ClientOptions,
  type ClientRequestOf,
  type Endpoint,
  type Problem,
  type ResponseOf,
} from '@crm/contracts';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type UseQueryOptions,
} from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import type { PaginationMode } from '@/components/grid/grid-state';
import { usePages } from './use-filters';

const BASE = '/api/v1';

export class ApiProblem extends Error {
  constructor(readonly problem: Problem) {
    super(
      problem.issues?.map((issue) => issue.message).join('. ') ?? problem.detail ?? problem.title,
    );
  }
}

async function send(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(BASE + url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('The server cannot be reached. Check your connection and try again.', {
      cause: error,
    });
  }
  if (response.ok) return response;
  const problem = problemSchema.safeParse(await response.json().catch(() => null));
  if (!problem.success) throw new Error('The server gave no usable answer. Try again in a minute.');
  if (problem.data.code === 'not_signed_in' && !location.pathname.startsWith('/sign-in')) {
    // In the phone app, signing in again returns to it rather than to the full CRM.
    const inPhoneApp = location.pathname === '/m' || location.pathname.startsWith('/m/');
    location.assign(inPhoneApp ? '/sign-in?to=phone' : '/sign-in');
  }
  throw new ApiProblem(problem.data);
}

export async function callApi<E extends Endpoint>(
  endpoint: E,
  request: ClientRequestOf<E> = {},
  options: ClientOptions = {},
  signal?: AbortSignal,
): Promise<ResponseOf<E>> {
  const { url, ...init } = toHttpRequest(endpoint, request, options);
  const response = await send(url, signal ? { ...init, signal } : init);
  return (response.status === 204 ? undefined : await response.json()) as ResponseOf<E>;
}

export async function uploadFile<E extends Endpoint>(
  endpoint: E,
  file: File,
  request: Partial<Pick<ClientRequestOf<E>, 'params' | 'query'>> = {},
): Promise<ResponseOf<E>> {
  const body = new FormData();
  body.set('file', file);
  const { url } = toHttpRequest(endpoint, request);
  const response = await send(url, { method: endpoint.method, body });
  return (await response.json()) as ResponseOf<E>;
}

/**
 * Downloads a file answer, such as a workbook, and hands it to the browser under `fileName`. An
 * error answer is thrown like any other call's, instead of being saved as the file.
 */
export async function downloadFile<E extends Endpoint>(
  endpoint: E,
  request: ClientRequestOf<E>,
  fileName: string,
): Promise<void> {
  const { url, ...init } = toHttpRequest(endpoint, request);
  const blob = await (await send(url, init)).blob();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  // The click has started the download; the address is no longer needed.
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

type QueryOptions<T> = Pick<UseQueryOptions<T>, 'enabled' | 'refetchInterval' | 'staleTime'>;

export interface PagedResponse<Row> {
  items: Row[];
  nextCursor: string | null;
}

export type PageItemOf<E extends Endpoint> =
  ResponseOf<E> extends PagedResponse<infer Row> ? Row : never;

export interface InfiniteScrollControl {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
}

/** Reads a cursor-paginated endpoint incrementally as the user scrolls. */
export function useInfiniteApi<E extends Endpoint>(
  endpoint: E,
  request: ClientRequestOf<E> = {},
  options: { enabled?: boolean; staleTime?: number } = {},
) {
  const result = useInfiniteQuery<
    PagedResponse<PageItemOf<E>>,
    Error,
    InfiniteData<PagedResponse<PageItemOf<E>>, string | undefined>,
    readonly unknown[],
    string | undefined
  >({
    queryKey: [endpoint.tag, endpoint.path, 'infinite', request],
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) => {
      const baseQuery = (request.query ?? {}) as Record<string, unknown>;
      const nextRequest: ClientRequestOf<E> = {
        ...request,
        query: {
          ...baseQuery,
          ...(pageParam ? { cursor: pageParam } : {}),
        } as ClientRequestOf<E>['query'],
      };
      return callApi(endpoint, nextRequest, {}, signal) as Promise<PagedResponse<PageItemOf<E>>>;
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: options.enabled,
    staleTime: options.staleTime,
  });

  const flatData = useMemo<PagedResponse<PageItemOf<E>> | undefined>(() => {
    if (!result.data) return undefined;
    const seen = new Set<string>();
    const items: PageItemOf<E>[] = [];
    for (const page of result.data.pages) {
      for (const item of page.items) {
        if (typeof item === 'object' && item !== null && 'id' in item) {
          const id = (item as { id: unknown }).id;
          if (typeof id === 'string') {
            if (seen.has(id)) continue;
            seen.add(id);
          }
        }
        items.push(item);
      }
    }
    const lastPage = result.data.pages.at(-1);
    return {
      items,
      nextCursor: lastPage?.nextCursor ?? null,
    };
  }, [result.data]);

  return {
    data: flatData,
    error: result.error,
    isPending: result.isPending,
    isPlaceholderData: result.isPlaceholderData,
    isFetching: result.isFetching,
    refetch: result.refetch,
    hasNextPage: result.hasNextPage,
    isFetchingNextPage: result.isFetchingNextPage,
    fetchNextPage: result.fetchNextPage,
  };
}

/** Unified pagination hook supporting both on-scroll infinite loading and classic page-by-page navigation. */
export function usePaginatedApi<E extends Endpoint>(
  endpoint: E,
  request: ClientRequestOf<E>,
  {
    filterKey,
    defaultMode = 'scroll',
    enabled = true,
  }: {
    filterKey: string;
    defaultMode?: PaginationMode;
    enabled?: boolean;
  },
) {
  const [paginationMode, setPaginationMode] = useState<PaginationMode>(defaultMode);
  const pages = usePages(filterKey);

  const pagedRequest = useMemo<ClientRequestOf<E>>(() => {
    if (!pages.cursor) return request;
    const baseQuery = (request.query ?? {}) as Record<string, unknown>;
    return {
      ...request,
      query: { ...baseQuery, cursor: pages.cursor } as ClientRequestOf<E>['query'],
    };
  }, [pages.cursor, request]);

  const infiniteQuery = useInfiniteApi(endpoint, request, {
    enabled: enabled && paginationMode === 'scroll',
  });
  const pagedQuery = useApi(endpoint, pagedRequest, {
    enabled: enabled && paginationMode === 'pages',
  });

  const isScroll = paginationMode === 'scroll';

  return {
    query: isScroll
      ? {
          data: infiniteQuery.data,
          error: infiniteQuery.error,
          isPending: infiniteQuery.isPending,
          isPlaceholderData: infiniteQuery.isPlaceholderData,
          isFetching: infiniteQuery.isFetching,
          refetch: infiniteQuery.refetch,
        }
      : {
          data: pagedQuery.data as PagedResponse<PageItemOf<E>> | undefined,
          error: pagedQuery.error,
          isPending: pagedQuery.isPending,
          isPlaceholderData: pagedQuery.isPlaceholderData,
          isFetching: pagedQuery.isFetching,
          refetch: pagedQuery.refetch,
        },
    pages: isScroll ? undefined : pages,
    infinite: isScroll
      ? {
          hasNextPage: infiniteQuery.hasNextPage,
          isFetchingNextPage: infiniteQuery.isFetchingNextPage,
          fetchNextPage: infiniteQuery.fetchNextPage,
        }
      : undefined,
    paginationMode,
    setPaginationMode,
    scrollResetKey: filterKey,
  };
}
export function useApi<E extends Endpoint>(
  endpoint: E,
  request: ClientRequestOf<E> = {},
  options: QueryOptions<ResponseOf<E>> = {},
) {
  return useQuery<ResponseOf<E>>({
    queryKey: [endpoint.tag, endpoint.path, request],
    queryFn: ({ signal }) => callApi(endpoint, request, {}, signal),
    placeholderData: keepPreviousData,
    ...options,
  });
}

interface ActionInput<E extends Endpoint> {
  request?: ClientRequestOf<E>;
  version?: number;
}

/** `crypto.randomUUID` does not exist on a page opened over plain HTTP, such as by a LAN address. */
export const newIdempotencyKey = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

/** Calls an endpoint that changes something, then refreshes the areas named in `refresh`. */
export function useAction<E extends Endpoint>(
  endpoint: E,
  refresh: readonly string[],
  onDone?: (result: ResponseOf<E>) => void,
) {
  const queries = useQueryClient();
  // Kept until the action succeeds, so a retry after a lost answer cannot repeat it.
  const key = useRef<string | null>(null);
  return useMutation({
    mutationFn: ({ request, version }: ActionInput<E>) => {
      key.current ??= newIdempotencyKey();
      return callApi(endpoint, request, {
        ...(version !== undefined && { version }),
        ...(endpoint.idempotent && { idempotencyKey: key.current }),
      });
    },
    onSuccess: async (result) => {
      key.current = null;
      onDone?.(result);
      await Promise.all(refresh.map((tag) => queries.invalidateQueries({ queryKey: [tag] })));
    },
  });
}
