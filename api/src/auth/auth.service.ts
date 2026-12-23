import type { PrismaClient } from '@crm/db';
import { hash, verify } from '@node-rs/argon2';
import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import {
  decrypt,
  encrypt,
  matchTotp,
  newTotpSecret,
  randomCode,
  sha256,
  totpUri,
} from './crypto.js';
import { SessionService, type SignedInSession } from './session.service.js';

/** The client, or a transaction of it. */
type Db = Pick<PrismaClient, 'user' | 'recoveryCode'>;

const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60 * 1000;
const RECOVERY_CODES = 10;

const recoveryHash = (code: string): string => sha256(code.toLowerCase().replace(/[^a-z0-9]/g, ''));

export const hashPassword = (password: string): Promise<string> => hash(password);

@Injectable()
export class AuthService {
  /** Compared when the email is unknown, so that the answer takes the same time. */
  private readonly unknownUserHash = hashPassword(randomCode(20));

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async signIn(
    email: string,
    password: string,
    ip: string,
    userAgent: string | undefined,
  ): Promise<string> {
    const user = await this.prisma.user.findFirst({
      where: { email: email.toLowerCase(), deletedAt: null, active: true },
    });
    const matches = await verify(user?.passwordHash ?? (await this.unknownUserHash), password);
    const locked = user?.lockedUntil && user.lockedUntil > new Date();
    if (!user?.passwordHash || locked) throw new ApiError('invalid_credentials');
    const actor: Actor = {
      userId: user.id,
      permissions: new Set(),
      agentId: null,
      scope: { kind: 'own', agentId: null },
      ip,
    };
    if (!matches) {
      await this.recordFailure(actor);
      throw new ApiError('invalid_credentials');
    }
    const token = await this.sessions.create(user.id, ip, userAgent);
    // With two-factor on, the counter is cleared only after the code, so codes cannot be guessed.
    if (!user.totpEnabledAt) await this.clearFailures(user.id);
    await audit(this.prisma, actor, 'auth.sign_in', 'user', user.id);
    return token;
  }

  async verifyTwoFactor(session: SignedInSession, actor: Actor, code: string): Promise<string> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    if (!user.totpSecret || !user.totpEnabledAt) throw new ApiError('invalid_credentials');
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ApiError('invalid_credentials');
    }
    const accepted =
      (await this.useTotp(user.id, decrypt(user.totpSecret, this.config.appSecret), code)) ||
      (await this.useRecoveryCode(user.id, code));
    if (!accepted) {
      await this.recordFailure(actor);
      throw new ApiError('invalid_credentials');
    }
    await this.clearFailures(user.id);
    await audit(this.prisma, actor, 'auth.two_factor_passed', 'user', user.id);
    return this.sessions.upgrade(session.id);
  }

  async startTwoFactor(session: SignedInSession): Promise<{ secret: string; uri: string }> {
    if (session.twoFactorEnabled) throw new ApiError('already_exists');
    const secret = newTotpSecret();
    await this.prisma.user.update({
      where: { id: session.user.id },
      data: { totpSecret: encrypt(secret, this.config.appSecret), totpLastStep: null },
    });
    return { secret, uri: totpUri(secret, session.user.email) };
  }

  async confirmTwoFactor(
    session: SignedInSession,
    actor: Actor,
    code: string,
  ): Promise<{ token: string; recoveryCodes: string[] }> {
    if (session.twoFactorEnabled) throw new ApiError('already_exists');
    const userId = session.user.id;
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const secret = user.totpSecret && decrypt(user.totpSecret, this.config.appSecret);
    if (!secret || !(await this.useTotp(userId, secret, code))) {
      throw new ApiError('invalid_credentials');
    }
    const recoveryCodes = Array.from(
      { length: RECOVERY_CODES },
      () => `${randomCode(5)}-${randomCode(5)}`,
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { totpEnabledAt: new Date(), version: { increment: 1 } },
      });
      await tx.recoveryCode.deleteMany({ where: { userId } });
      await tx.recoveryCode.createMany({
        data: recoveryCodes.map((value) => ({ userId, codeHash: recoveryHash(value) })),
      });
      await audit(tx, actor, 'auth.two_factor_enabled', 'user', userId);
    });
    return { token: await this.sessions.upgrade(session.id), recoveryCodes };
  }

  /**
   * Turns off the user's own two-factor sign-in. Roles that require it (spec §13.1) keep it on.
   * Both the password and a code are asked, so a session left open is not enough to weaken it.
   */
  async disableTwoFactor(
    session: SignedInSession,
    actor: Actor,
    password: string,
    code: string,
  ): Promise<void> {
    if (session.next === 'two_factor') throw new ApiError('two_factor_required');
    if (!session.twoFactorEnabled) throw new ApiError('not_found');
    if (session.twoFactorRequired) throw new ApiError('two_factor_mandatory');
    const userId = session.user.id;
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ApiError('invalid_credentials');
    }
    const passwordMatches =
      user.passwordHash !== null && (await verify(user.passwordHash, password));
    const secret = user.totpSecret && decrypt(user.totpSecret, this.config.appSecret);
    // The code is used up in the same transaction, so a failed write leaves it usable.
    const accepted = await this.prisma.$transaction(async (tx) => {
      const codeAccepted =
        passwordMatches &&
        secret !== null &&
        ((await this.useTotp(userId, secret, code, tx)) ||
          (await this.useRecoveryCode(userId, code, tx)));
      if (!codeAccepted) return false;
      await tx.user.update({
        where: { id: userId },
        data: {
          totpEnabledAt: null,
          totpSecret: null,
          totpLastStep: null,
          failedSignIns: 0,
          version: { increment: 1 },
        },
      });
      await tx.recoveryCode.deleteMany({ where: { userId } });
      await tx.session.deleteMany({ where: { userId, id: { not: session.id } } });
      await audit(tx, actor, 'auth.two_factor_disabled', 'user', userId);
      return true;
    });
    if (!accepted) {
      await this.recordFailure(actor);
      throw new ApiError('invalid_credentials');
    }
  }

  async changePassword(
    session: SignedInSession,
    actor: Actor,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    if (session.next === 'two_factor') throw new ApiError('two_factor_required');
    const userId = session.user.id;
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.passwordHash || !(await verify(user.passwordHash, currentPassword))) {
      throw new ApiError('invalid_credentials');
    }
    if (currentPassword === newPassword) {
      throw new ApiError('validation_failed', undefined, [
        { path: 'newPassword', message: 'Choose a password that is different' },
      ]);
    }
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, mustChangePassword: false, version: { increment: 1 } },
      });
      await tx.session.deleteMany({ where: { userId, id: { not: session.id } } });
      await audit(tx, actor, 'auth.password_changed', 'user', userId);
    });
  }

  /** Accepts each time step once, even when two requests arrive together. */
  private async useTotp(
    userId: string,
    secret: string,
    code: string,
    db: Db = this.prisma,
  ): Promise<boolean> {
    const step = matchTotp(secret, code);
    if (step === null) return false;
    const { count } = await db.user.updateMany({
      where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  }

  private async useRecoveryCode(
    userId: string,
    code: string,
    db: Db = this.prisma,
  ): Promise<boolean> {
    const { count } = await db.recoveryCode.updateMany({
      where: { userId, codeHash: recoveryHash(code), usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1;
  }

  private async recordFailure(actor: Actor): Promise<void> {
    const { userId } = actor;
    await this.prisma.$transaction(async (tx) => {
      const { failedSignIns } = await tx.user.update({
        where: { id: userId },
        data: { failedSignIns: { increment: 1 } },
        select: { failedSignIns: true },
      });
      if (failedSignIns < MAX_FAILURES) return;
      await tx.user.update({
        where: { id: userId },
        data: { failedSignIns: 0, lockedUntil: new Date(Date.now() + LOCK_MS) },
      });
      await audit(tx, actor, 'auth.locked', 'user', userId);
    });
  }

  private async clearFailures(userId: string): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id: userId },
      data: { failedSignIns: 0, lockedUntil: null },
    });
  }
}
