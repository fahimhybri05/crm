import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import { Controller, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { CurrentActor, CurrentSession, Input, Route, type ApiRequest } from '../common/route.js';
import { CONFIG } from '../common/tokens.js';
import type { Config } from '../config.js';
import { AuthService } from './auth.service.js';
import {
  SESSION_COOKIE,
  SESSION_SECONDS,
  SessionService,
  viewSession,
  type SessionView,
  type SignedInSession,
} from './session.service.js';

const { auth } = api;

@Controller()
export class AuthController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(AuthService) private readonly service: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  @Route(auth.signIn)
  async signIn(
    @Input() { body }: RequestOf<typeof auth.signIn>,
    @Req() request: ApiRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionView> {
    const token = await this.service.signIn(
      body.email,
      body.password,
      request.ip,
      request.headers['user-agent'],
    );
    return this.respond(token, reply);
  }

  @Route(auth.verifyTwoFactor)
  async verifyTwoFactor(
    @Input() { body }: RequestOf<typeof auth.verifyTwoFactor>,
    @CurrentSession() session: SignedInSession,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionView> {
    return this.respond(await this.service.verifyTwoFactor(session, actor, body.code), reply);
  }

  @Route(auth.startTwoFactor)
  startTwoFactor(
    @CurrentSession() session: SignedInSession,
  ): Promise<ResponseOf<typeof auth.startTwoFactor>> {
    return this.service.startTwoFactor(session);
  }

  @Route(auth.confirmTwoFactor)
  async confirmTwoFactor(
    @Input() { body }: RequestOf<typeof auth.confirmTwoFactor>,
    @CurrentSession() session: SignedInSession,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ResponseOf<typeof auth.confirmTwoFactor>> {
    const { token, recoveryCodes } = await this.service.confirmTwoFactor(session, actor, body.code);
    this.setCookie(token, reply);
    return { recoveryCodes };
  }

  @Route(auth.disableTwoFactor)
  disableTwoFactor(
    @Input() { body }: RequestOf<typeof auth.disableTwoFactor>,
    @CurrentSession() session: SignedInSession,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    return this.service.disableTwoFactor(session, actor, body.password, body.code);
  }

  @Route(auth.changePassword)
  changePassword(
    @Input() { body }: RequestOf<typeof auth.changePassword>,
    @CurrentSession() session: SignedInSession,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    return this.service.changePassword(session, actor, body.currentPassword, body.newPassword);
  }

  @Route(auth.me)
  me(@CurrentSession() session: SignedInSession): SessionView {
    return viewSession(session);
  }

  @Route(auth.signOut)
  async signOut(
    @CurrentSession() session: SignedInSession,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.sessions.end(session.id);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  private async respond(token: string, reply: FastifyReply): Promise<SessionView> {
    const session = await this.sessions.find(token);
    if (!session) throw new ApiError('not_signed_in');
    this.setCookie(token, reply);
    return viewSession(session);
  }

  private setCookie(token: string, reply: FastifyReply): void {
    void reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.secureCookies,
      maxAge: SESSION_SECONDS,
    });
  }
}
