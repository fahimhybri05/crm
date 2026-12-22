import type { Endpoint } from '@crm/contracts';
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { z } from 'zod';
import { ApiError } from './api-error.js';
import { ENDPOINT, type ApiRequest, type UploadedFile } from './route.js';

function parse(schema: z.ZodType | undefined, value: unknown): unknown {
  if (!schema) return undefined;
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  throw new ApiError(
    'validation_failed',
    undefined,
    result.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
  );
}

function readVersion(endpoint: Endpoint, request: ApiRequest): number | undefined {
  if (!endpoint.ifMatch) return undefined;
  const header = request.headers['if-match'];
  if (!header) throw new ApiError('if_match_required');
  const version = /^"?(\d{1,9})"?$/.exec(header)?.[1];
  if (!version) throw new ApiError('validation_failed', 'If-Match must hold a version number.');
  return Number(version);
}

function readIdempotencyKey(endpoint: Endpoint, request: ApiRequest): string | undefined {
  if (!endpoint.idempotent) return undefined;
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string') throw new ApiError('idempotency_key_required');
  if (!/^[\w-]{8,100}$/.test(key)) {
    throw new ApiError(
      'validation_failed',
      'Idempotency-Key must have 8 to 100 letters, digits, "-" or "_".',
    );
  }
  return key;
}

async function readFile(
  endpoint: Endpoint,
  request: ApiRequest,
): Promise<UploadedFile | undefined> {
  if (!endpoint.upload) return undefined;
  const part = request.isMultipart() ? await request.file() : undefined;
  if (part?.fieldname !== 'file')
    throw new ApiError('invalid_file', 'Send one field named "file".');
  return { name: part.filename, content: await part.toBuffer() };
}

/**
 * Applies the endpoint definition around its handler. The response passes through its schema, so
 * a field that is not documented can never leak.
 */
@Injectable()
export class ContractInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const endpoint = Reflect.getMetadata(ENDPOINT, context.getHandler()) as Endpoint;
    const request = context.switchToHttp().getRequest<ApiRequest>();
    request.input = {
      params: parse(endpoint.params, request.params),
      query: parse(endpoint.query, request.query),
      body: parse(endpoint.body, request.body),
      version: readVersion(endpoint, request),
      idempotencyKey: readIdempotencyKey(endpoint, request),
      file: await readFile(endpoint, request),
    };
    const { response } = endpoint;
    return next
      .handle()
      .pipe(
        map((value: unknown) =>
          response === null
            ? undefined
            : response === 'csv' || response === 'file'
              ? value
              : response.parse(value),
        ),
      );
  }
}
