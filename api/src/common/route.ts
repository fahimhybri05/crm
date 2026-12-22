import type { Endpoint } from '@crm/contracts';
import {
  applyDecorators,
  createParamDecorator,
  HttpCode,
  RequestMapping,
  RequestMethod,
  SetMetadata,
  type ExecutionContext,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { SignedInSession } from '../auth/session.service.js';
import type { Actor } from './actor.js';

export const ENDPOINT = 'crm:endpoint';

export interface UploadedFile {
  name: string;
  content: Buffer;
}

export interface ApiRequest extends FastifyRequest {
  session?: SignedInSession;
  actor?: Actor;
  input?: {
    params: unknown;
    query: unknown;
    body: unknown;
    version: number | undefined;
    idempotencyKey: string | undefined;
    file: UploadedFile | undefined;
  };
}

/** Serves an endpoint definition: route, access check, validation and response shape. */
export const Route = (endpoint: Endpoint): MethodDecorator =>
  applyDecorators(
    SetMetadata(ENDPOINT, endpoint),
    RequestMapping({ path: endpoint.path, method: RequestMethod[endpoint.method] }),
    HttpCode(endpoint.status ?? 200),
  );

const request = (context: ExecutionContext): ApiRequest =>
  context.switchToHttp().getRequest<ApiRequest>();

/** The validated request: params, query, body, If-Match version, idempotency key and file. */
export const Input = createParamDecorator((_: unknown, context: ExecutionContext) => {
  return request(context).input;
});
export const CurrentActor = createParamDecorator((_: unknown, context: ExecutionContext) => {
  return request(context).actor;
});
export const CurrentSession = createParamDecorator((_: unknown, context: ExecutionContext) => {
  return request(context).session;
});
/** The client address, for public endpoints that have no actor. */
export const ClientIp = createParamDecorator((_: unknown, context: ExecutionContext) => {
  return request(context).ip;
});
