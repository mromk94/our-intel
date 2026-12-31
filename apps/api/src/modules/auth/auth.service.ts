import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';

/**
 * Session issuance + validation. Full registration/login flows are Prompt 06 —
 * this module already issues REAL sessions (hashed tokens in user_sessions).
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  static hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * Dev-only session mint for an existing user — used by tests and local dev
   * until Prompt 06 ships real login. Disabled outside development.
   */
  async devSession(handle: string) {
    if (this.config.get('env') === 'production') {
      throw new UnauthorizedException('Dev sessions are disabled in production');
    }
    const user = await this.prisma.user.findUnique({ where: { handle } });
    if (!user) throw new UnauthorizedException(`Unknown handle '${handle}'`);

    const token = `oi_dev_${randomBytes(24).toString('hex')}`;
    const session = await this.prisma.userSession.create({
      data: {
        userId: user.id,
        tokenHash: AuthService.hashToken(token),
        expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      },
    });
    return { token, expiresAt: session.expiresAt, userId: user.id, handle: user.handle };
  }

  async logout(tokenHash: string) {
    await this.prisma.userSession.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revoked: true };
  }
}
