import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@prisma/client';

/** Requires one of the given roles — enforced by RolesGuard. */
export const ROLES_KEY = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
