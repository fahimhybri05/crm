import { ERROR_CODES, type Problem } from '@crm/contracts';
import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError, toApiError } from './api-error.js';

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const known = toApiError(error);
    if (!known) request.log.error({ err: error }, 'Unhandled error');
    const failure = known ?? new ApiError('internal_error');
    const problem: Problem = {
      type: `urn:crm:error:${failure.code}`,
      title: ERROR_CODES[failure.code][1],
      status: failure.status,
      code: failure.code,
      requestId: request.id,
      ...(failure.detail && { detail: failure.detail }),
      ...(failure.issues && { issues: failure.issues }),
    };
    void http
      .getResponse<FastifyReply>()
      .status(failure.status)
      .header('content-type', 'application/problem+json; charset=utf-8')
      .send(problem);
  }
}
