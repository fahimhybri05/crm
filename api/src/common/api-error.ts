import { ERROR_CODES, type ErrorCode } from '@crm/contracts';

export interface Issue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
    readonly issues?: Issue[],
  ) {
    super(detail ?? ERROR_CODES[code][1]);
    this.status = ERROR_CODES[code][0];
  }
}

export const invalid = (path: string, message: string): ApiError =>
  new ApiError('validation_failed', undefined, [{ path, message }]);

const prismaCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

export const isUniqueViolation = (error: unknown): boolean => prismaCode(error) === 'P2002';

/** Translates errors that every endpoint can meet. Returns null for an unexpected failure. */
export function toApiError(error: unknown): ApiError | null {
  if (error instanceof ApiError) return error;
  switch (prismaCode(error)) {
    case 'P2002':
      return new ApiError('already_exists');
    case 'P2025':
      return new ApiError('not_found');
    case 'P2034':
      return new ApiError('version_conflict');
    case 'FST_REQ_FILE_TOO_LARGE':
    case 'FST_ERR_CTP_BODY_TOO_LARGE':
      return new ApiError('file_too_large');
  }
  if (typeof error !== 'object' || error === null) return null;
  const status =
    'getStatus' in error && typeof error.getStatus === 'function'
      ? Number(error.getStatus())
      : 'statusCode' in error
        ? Number(error.statusCode)
        : 500;
  if (status === 404) return new ApiError('not_found');
  if (status === 429) return new ApiError('rate_limited');
  if (status >= 400 && status < 500) return new ApiError('validation_failed');
  return null;
}
