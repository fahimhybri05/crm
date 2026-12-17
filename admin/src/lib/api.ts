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
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryOptions,
} from '@tanstack/react-query';
import { useRef } from 'react';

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
  } catch {
    throw new Error('The server cannot be reached. Check your connection and try again.');
  }
  if (response.ok) return response;
  const problem = problemSchema.safeParse(await response.json().catch(() => null));
  if (!problem.success) throw new Error('The server gave no usable answer. Try again in a minute.');
  if (problem.data.code === 'not_signed_in' && !location.pathname.startsWith('/sign-in')) {
    location.assign('/sign-in');
  }
  throw new ApiProblem(problem.data);
}

export async function callApi<E extends Endpoint>(
  endpoint: E,
  request: ClientRequestOf<E> = {},
  options: ClientOptions = {},
): Promise<ResponseOf<E>> {
  const { url, ...init } = toHttpRequest(endpoint, request, options);
  const response = await send(url, init);
  return (response.status === 204 ? undefined : await response.json()) as ResponseOf<E>;
}

export async function uploadFile<E extends Endpoint>(
  endpoint: E,
  file: File,
): Promise<ResponseOf<E>> {
  const body = new FormData();
  body.set('file', file);
  const response = await send(endpoint.path, { method: endpoint.method, body });
  return (await response.json()) as ResponseOf<E>;
}

type QueryOptions<T> = Pick<UseQueryOptions<T>, 'enabled' | 'refetchInterval' | 'staleTime'>;

/** Reads an endpoint. Keys start with the endpoint's tag, so a change can refresh one area. */
export function useApi<E extends Endpoint>(
  endpoint: E,
  request: ClientRequestOf<E> = {},
  options: QueryOptions<ResponseOf<E>> = {},
) {
  return useQuery<ResponseOf<E>>({
    queryKey: [endpoint.tag, endpoint.path, request],
    queryFn: () => callApi(endpoint, request),
    placeholderData: keepPreviousData,
    ...options,
  });
}

interface ActionInput<E extends Endpoint> {
  request?: ClientRequestOf<E>;
  version?: number;
}

/** `crypto.randomUUID` does not exist on a page opened over plain HTTP, such as by a LAN address. */
const newKey = (): string =>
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
      key.current ??= newKey();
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
