import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { IS_PUBLIC_ROUTE } from './public.decorator';

/**
 * Bearer-token auth guard — resolves `Authorization: Bearer <token>` against
 * user_sessions (tokens stored as SHA-256 hashes). Attaches `req.user`.
 * Real registration/login/token issuance lands in Prompt 06 — this guard
 * already enforces real session semantics.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_ROUTE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const header: string | undefined = request.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    if (!token) throw new UnauthorizedException('Missing bearer token');

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!session || session.revokedAt !== null || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('Invalid or expired session');
    }
    if (session.user.status !== 'ACTIVE' || session.user.deletedAt !== null) {
      throw new UnauthorizedException('Account is not active');
    }

    request.user = session.user;
    return true;
  }
}
