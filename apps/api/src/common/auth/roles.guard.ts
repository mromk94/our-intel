import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@prisma/client';
import { ROLES_KEY } from './roles.decorator';

/** Role-based authorization — runs after AuthGuard has attached req.user. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = context.switchToHttp().getRequest().user;
    // SUPER_ADMIN is granted every permission — enforced here, on the backend.
    if (!user || (user.role !== 'SUPER_ADMIN' && !required.includes(user.role))) {
      throw new ForbiddenException('Insufficient role for this action');
    }
    return true;
  }
}
