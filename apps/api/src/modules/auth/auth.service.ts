import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomInt } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../redis/redis.service';
import { MailService } from '../../common/mail/mail.service';
import { hashPassword, randomToken, verifyPassword } from '../../common/auth/passwords';
import type { Prisma, VerificationTokenKind } from '@prisma/client';

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days
const EMAIL_VERIFY_TTL_MS = 24 * 3600 * 1000;
const PHONE_CODE_TTL_MS = 10 * 60 * 1000;
const RESET_TTL_MS = 3600 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
interface SessionMeta {
  ip?: string;
  userAgent?: string;
  deviceId?: string;
  deviceLabel?: string;
}

/**
 * Registration, login, refresh-token rotation, verification tokens and
 * device/session management. Bearer sessions are opaque tokens stored as
 * SHA-256 hashes in user_sessions — the AuthGuard resolves them.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly mail: MailService,
  ) {}

  static hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  // ------------------------------------------------------------------
  // rate limiting
  // ------------------------------------------------------------------

  /**
   * Sliding-window per-IP counter via Redis INCR. Fails open when Redis is
   * unreachable — the per-account lockout still guards the login path.
   */
  private async rateLimit(bucket: string, ip: string, limit: number, windowSec: number) {
    try {
      const key = `rl:auth:${bucket}:${ip || 'unknown'}`;
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, windowSec);
      if (n > limit) {
        throw new HttpException('Too many attempts — try again later', HttpStatus.TOO_MANY_REQUESTS);
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.warn(`rate-limit backend unavailable: ${error instanceof Error ? error.message : error}`);
    }
  }

  // ------------------------------------------------------------------
  // sessions
  // ------------------------------------------------------------------

  private async issueSession(userId: string, meta: SessionMeta = {}) {
    const token = randomToken('oi_');
    const session = await this.prisma.userSession.create({
      data: {
        userId,
        tokenHash: AuthService.hashToken(token),
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        lastUsedAt: new Date(),
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        deviceId: meta.deviceId ?? null,
        deviceLabel: meta.deviceLabel ?? null,
      },
    });
    return { token, session };
  }

  /**
   * Dev-only session mint for an existing user — used by tests and local dev.
   * Disabled outside development.
   */
  async devSession(handle: string) {
    if (this.config.get('env') === 'production') {
      throw new UnauthorizedException('Dev sessions are disabled in production');
    }
    const user = await this.prisma.user.findUnique({ where: { handle } });
    if (!user) throw new UnauthorizedException(`Unknown handle '${handle}'`);
    const { token, session } = await this.issueSession(user.id);
    return { token, expiresAt: session.expiresAt, userId: user.id, handle: user.handle };
  }

  async logout(tokenHash: string) {
    await this.prisma.userSession.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revoked: true };
  }

  // ------------------------------------------------------------------
  // registration / login
  // ------------------------------------------------------------------

  async register(dto: {
    email: string; handle: string; password: string; phone?: string; displayName?: string;
  }, meta: SessionMeta) {
    await this.rateLimit('register', meta.ip ?? '', 5, 60);
    const email = dto.email.toLowerCase().trim();
    const handle = dto.handle.toLowerCase().trim();
    const taken = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { handle }] },
      select: { email: true, handle: true },
    });
    if (taken) {
      throw new ConflictException(
        taken.email === email ? 'Email already registered' : 'Handle already taken',
      );
    }
    const passwordHash = await hashPassword(dto.password);
    const { token, session } = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email, handle, passwordHash, phone: dto.phone ?? null,
          profile: { create: { displayName: dto.displayName ?? handle } },
          preferences: { create: {} },
        },
      });
      const issued = await this.issueSessionIn(tx, user.id, meta);
      return issued;
    });
    await this.sendEmailVerificationByEmail(email);
    return {
      userId: session.userId, handle, email,
      token, expiresAt: session.expiresAt,
      emailVerificationSent: true,
    };
  }

  private async issueSessionIn(tx: Prisma.TransactionClient, userId: string, meta: SessionMeta) {
    const token = randomToken('oi_');
    const session = await tx.userSession.create({
      data: {
        userId,
        tokenHash: AuthService.hashToken(token),
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        lastUsedAt: new Date(),
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        deviceId: meta.deviceId ?? null,
        deviceLabel: meta.deviceLabel ?? null,
      },
    });
    return { token, session };
  }

  async login(dto: { identity: string; password: string }, meta: SessionMeta) {
    await this.rateLimit('login', meta.ip ?? '', 10, 60);
    const identity = dto.identity.toLowerCase().trim();
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ email: identity }, { handle: identity }], deletedAt: null },
    });
    // Uniform failure — never reveal which of email/handle/password was wrong.
    const fail = async () => {
      if (user) {
        const failedAttempts = user.failedAttempts + 1;
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            failedAttempts,
            ...(failedAttempts >= MAX_FAILED_ATTEMPTS
              ? { lockedUntil: new Date(Date.now() + LOCKOUT_MS) }
              : {}),
          },
        });
      }
      throw new UnauthorizedException('Invalid credentials');
    };

    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException('Invalid credentials');
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException(
        `Account locked until ${user.lockedUntil.toISOString()} — too many failed attempts`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!(await verifyPassword(dto.password, user.passwordHash))) await fail();

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null },
    });
    if (meta.deviceId) {
      await this.prisma.userDevice.updateMany({
        where: { id: meta.deviceId, userId: user.id },
        data: { lastSeenAt: new Date() },
      });
    }
    const { token, session } = await this.issueSession(user.id, meta);
    return {
      token, expiresAt: session.expiresAt,
      userId: user.id, handle: user.handle,
      emailVerified: user.emailVerifiedAt !== null,
    };
  }

  // ------------------------------------------------------------------
  // refresh-token rotation
  // ------------------------------------------------------------------

  /**
   * Rotate a session token. The old session is revoked and linked to its
   * replacement; presenting an already-rotated or revoked token revokes the
   * entire family (theft/reuse detection).
   */
  async refresh(rawToken: string, meta: SessionMeta) {
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash: AuthService.hashToken(rawToken) },
    });
    if (!session) throw new UnauthorizedException('Unknown session token');

    if (session.revokedAt !== null || session.replacedById !== null) {
      await this.prisma.userSession.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.logger.warn(`rotated-token reuse for user ${session.userId} — all sessions revoked`);
      throw new UnauthorizedException('Token reuse detected — all sessions revoked');
    }
    if (session.expiresAt <= new Date()) {
      await this.prisma.userSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Session expired');
    }

    return this.prisma.$transaction(async (tx) => {
      const { token, session: fresh } = await this.issueSessionIn(tx, session.userId, {
        ip: meta.ip ?? session.ip ?? undefined,
        userAgent: meta.userAgent ?? session.userAgent ?? undefined,
        deviceId: meta.deviceId ?? session.deviceId ?? undefined,
        deviceLabel: meta.deviceLabel ?? session.deviceLabel ?? undefined,
      });
      await tx.userSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), replacedById: fresh.id },
      });
      return { token, expiresAt: fresh.expiresAt, userId: session.userId };
    });
  }

  // ------------------------------------------------------------------
  // sessions + devices
  // ------------------------------------------------------------------

  async listSessions(userId: string, currentTokenHash?: string) {
    const sessions = await this.prisma.userSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, ip: true, userAgent: true, deviceLabel: true, deviceId: true,
        lastUsedAt: true, createdAt: true, expiresAt: true, tokenHash: true,
      },
    });
    return sessions.map(({ tokenHash, ...s }) => ({
      ...s,
      current: tokenHash === currentTokenHash,
    }));
  }

  async revokeSession(userId: string, sessionId: string) {
    const res = await this.prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Session not found');
    return { revoked: true };
  }

  async revokeAllSessions(userId: string, exceptTokenHash?: string) {
    await this.prisma.userSession.updateMany({
      where: {
        userId, revokedAt: null,
        ...(exceptTokenHash ? { tokenHash: { not: exceptTokenHash } } : {}),
      },
      data: { revokedAt: new Date() },
    });
    return { revoked: true };
  }

  async registerDevice(userId: string, dto: { kind: string; pushToken?: string; label?: string }) {
    if (dto.pushToken) {
      const existing = await this.prisma.userDevice.findFirst({
        where: { userId, pushToken: dto.pushToken },
      });
      if (existing) {
        return this.prisma.userDevice.update({
          where: { id: existing.id },
          data: { kind: dto.kind, lastSeenAt: new Date() },
        });
      }
    }
    return this.prisma.userDevice.create({
      data: { userId, kind: dto.kind, pushToken: dto.pushToken ?? null },
    });
  }

  listDevices(userId: string) {
    return this.prisma.userDevice.findMany({
      where: { userId },
      orderBy: { lastSeenAt: 'desc' },
    });
  }

  async removeDevice(userId: string, deviceId: string) {
    const res = await this.prisma.userDevice.deleteMany({
      where: { id: deviceId, userId },
    });
    if (res.count === 0) throw new NotFoundException('Device not found');
    return { removed: true };
  }

  // ------------------------------------------------------------------
  // verification tokens
  // ------------------------------------------------------------------

  private async issueVerificationToken(
    userId: string,
    kind: VerificationTokenKind,
    ttlMs: number,
    raw: string,
  ) {
    await this.prisma.verificationToken.updateMany({
      where: { userId, kind, consumedAt: null },
      data: { consumedAt: new Date() }, // supersede older outstanding tokens
    });
    return this.prisma.verificationToken.create({
      data: {
        userId, kind,
        tokenHash: AuthService.hashToken(raw),
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
  }

  private async consumeToken(userId: string, kind: VerificationTokenKind, raw: string) {
    const token = await this.prisma.verificationToken.findFirst({
      where: { userId, kind, tokenHash: AuthService.hashToken(raw), consumedAt: null },
    });
    if (!token) throw new BadRequestException('Invalid or expired token');
    if (token.expiresAt <= new Date()) {
      throw new BadRequestException('Token expired — request a new one');
    }
    await this.prisma.verificationToken.update({
      where: { id: token.id },
      data: { consumedAt: new Date() },
    });
    return token;
  }

  private async sendEmailVerificationByEmail(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return;
    await this.sendEmailVerification(user.id, user.email);
  }

  async sendEmailVerification(userId: string, email?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.emailVerifiedAt) return { sent: false, alreadyVerified: true };
    const to = email ?? user.email;
    const raw = randomToken('oi_v_');
    await this.issueVerificationToken(userId, 'EMAIL_VERIFY', EMAIL_VERIFY_TTL_MS, raw);
    const link = `${this.config.get('web.baseUrl')}/verify-email?token=${raw}`;
    await this.mail.send(
      to,
      'Verify your Our Intel account',
      `Welcome to Our Intel.\n\nVerify this email address:\n${link}\n\nThe link expires in 24 hours.`,
    );
    return { sent: true };
  }

  async verifyEmailToken(raw: string) {
    const token = await this.prisma.verificationToken.findFirst({
      where: { kind: 'EMAIL_VERIFY', tokenHash: AuthService.hashToken(raw), consumedAt: null },
    });
    if (!token) throw new BadRequestException('Invalid verification link');
    if (token.expiresAt <= new Date()) {
      throw new BadRequestException('Verification link expired — request a new one');
    }
    await this.prisma.$transaction([
      this.prisma.verificationToken.update({
        where: { id: token.id },
        data: { consumedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: token.userId },
        data: { emailVerifiedAt: new Date() },
      }),
    ]);
    return { verified: true, userId: token.userId };
  }

  // ------------------------------------------------------------------
  // phone verification (optional)
  // ------------------------------------------------------------------

  async sendPhoneCode(userId: string, phone: string) {
    const clash = await this.prisma.user.findFirst({
      where: { phone, id: { not: userId } },
      select: { id: true },
    });
    if (clash) throw new ConflictException('Phone number already in use');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.issueVerificationToken(userId, 'PHONE_VERIFY', PHONE_CODE_TTL_MS, `${phone}:${code}`);
    await this.prisma.user.update({ where: { id: userId }, data: { phone } });
    // No SMS provider wired yet — the code rides the transactional outbox for
    // the notification worker to deliver; in dev it is returned for testing.
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'USER',
        aggregateId: userId,
        eventType: 'auth.phone_code.requested',
        payload: { phone, code },
      },
    });
    const isProd = this.config.get('env') === 'production';
    return { sent: true, ...(isProd ? {} : { devCode: code }) };
  }

  async verifyPhoneCode(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.phone) throw new BadRequestException('No phone number on file');
    await this.consumeToken(userId, 'PHONE_VERIFY', `${user.phone}:${code}`);
    await this.prisma.user.update({
      where: { id: userId },
      data: { phoneVerifiedAt: new Date() },
    });
    return { verified: true };
  }

  // ------------------------------------------------------------------
  // password recovery
  // ------------------------------------------------------------------

  async recover(email: string, ip: string) {
    await this.rateLimit('recover', ip, 5, 60);
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
    });
    // Uniform response whether or not the account exists.
    if (!user) return { sent: true };
    const raw = randomToken('oi_r_');
    await this.issueVerificationToken(user.id, 'PASSWORD_RESET', RESET_TTL_MS, raw);
    const link = `${this.config.get('web.baseUrl')}/reset-password?token=${raw}`;
    await this.mail.send(
      user.email,
      'Reset your Our Intel password',
      `A password reset was requested for your account.\n\nReset link:\n${link}\n\nThe link expires in 1 hour. If you did not request this, ignore this email.`,
    );
    return { sent: true };
  }

  async resetPassword(raw: string, newPassword: string) {
    const token = await this.prisma.verificationToken.findFirst({
      where: { kind: 'PASSWORD_RESET', tokenHash: AuthService.hashToken(raw), consumedAt: null },
    });
    if (!token) throw new BadRequestException('Invalid reset link');
    if (token.expiresAt <= new Date()) {
      throw new BadRequestException('Reset link expired — request a new one');
    }
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction([
      this.prisma.verificationToken.update({
        where: { id: token.id },
        data: { consumedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: token.userId },
        data: { passwordHash, failedAttempts: 0, lockedUntil: null },
      }),
      // Reset kills every session — a stolen token can't keep a live session.
      this.prisma.userSession.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { reset: true };
  }
}
