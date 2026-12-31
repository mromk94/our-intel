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

    const request = context.switchToHttp().getRequest();
    const header: string | undefined = request.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;

    // Public routes: token is OPTIONAL — resolve it if present so handlers
    // can still tell who is asking (e.g. diplomatic gating), never 401.
    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException('Missing bearer token');
    }

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    const valid =
      session &&
      session.revokedAt === null &&
      session.expiresAt > new Date() &&
      session.user.status === 'ACTIVE' &&
      session.user.deletedAt === null;

    if (!valid) {
      if (isPublic) return true; // anonymous access is fine on public routes
      throw new UnauthorizedException('Invalid or expired session');
    }

    request.user = session.user;
    // Track real last-use for session/device management.
    this.prisma.userSession
      .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
    return true;
  }
}
