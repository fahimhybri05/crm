import type { Endpoint } from '@crm/contracts';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { apiTokenMayCall } from '@crm/domain';
import { ApiTokensService } from '../api-tokens/api-tokens.service.js';
import { SESSION_COOKIE, SessionService, type NextStep } from '../auth/session.service.js';
import type { Config } from '../config.js';
import { ApiError } from './api-error.js';
import { ENDPOINT, type ApiRequest } from './route.js';
import { CONFIG } from './tokens.js';

const STEP_ERRORS = {
  two_factor: 'two_factor_required',
  change_password: 'password_change_required',
  set_up_two_factor: 'two_factor_setup_required',
} as const satisfies Record<NextStep, string>;

/**
 * Order: request origin, then an API token or the session, pending sign-in step, permission.
 * A request with an Authorization header is judged by its token alone; any cookie is ignored.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(ApiTokensService) private readonly apiTokens: ApiTokensService,
  ) {}

  /** The website may call public endpoints only; everything else is for the admin app. */
  private originAllowed(origin: string, endpoint: Endpoint): boolean {
    return (
      this.config.adminOrigins.includes(origin) ||
      (endpoint.access === 'public' && this.config.websiteOrigins.includes(origin))
    );
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const endpoint = Reflect.getMetadata(ENDPOINT, context.getHandler()) as Endpoint | undefined;
    if (!endpoint) throw new Error('Every handler must use @Route');
    const request = context.switchToHttp().getRequest<ApiRequest>();
    const { origin } = request.headers;
    if (request.method !== 'GET' && origin && !this.originAllowed(origin, endpoint)) {
      throw new ApiError('origin_not_allowed');
    }
    if (endpoint.access === 'public') return true;

    const authorization = request.headers.authorization;
    if (authorization !== undefined) return this.byToken(request, endpoint, authorization);

    const token = request.cookies[SESSION_COOKIE];
    const session = token ? await this.sessions.find(token) : null;
    if (!session) throw new ApiError('not_signed_in');
    request.session = session;
    request.actor = {
      userId: session.user.id,
      permissions: new Set(session.permissions),
      agentId: session.agentId,
      scope: session.scope,
      ip: request.ip,
    };
    if (endpoint.access === 'partial') return true;
    if (session.next) throw new ApiError(STEP_ERRORS[session.next]);
    if (endpoint.permission && !request.actor.permissions.has(endpoint.permission)) {
      throw new ApiError('forbidden', `This needs the permission "${endpoint.permission}".`);
    }
    return true;
  }

  private async byToken(
    request: ApiRequest,
    endpoint: Endpoint,
    authorization: string,
  ): Promise<boolean> {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
    const access = token ? await this.apiTokens.authenticate(token) : null;
    if (!access) {
      throw new ApiError(
        'not_signed_in',
        'The API token is not valid, has expired or was revoked.',
      );
    }
    const permissions = new Set(access.permissions);
    if (!apiTokenMayCall(endpoint, permissions)) {
      throw new ApiError(
        'forbidden',
        'API tokens only read, and only what their scopes and their owner allow.',
      );
    }
    request.actor = {
      userId: access.userId,
      permissions,
      agentId: access.agentId,
      scope: access.scope,
      ip: request.ip,
      apiTokenId: access.tokenId,
    };
    return true;
  }
}
