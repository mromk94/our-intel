import type { UserRole } from '@prisma/client';

/**
 * Role sets for @Roles(...) — backend-enforced permission groups.
 * SUPER_ADMIN bypasses every check inside RolesGuard, so it is never listed.
 *
 *   STAFF_READ        — any operational staff incl. read-only ANALYST
 *   MODERATION        — content moderation + account actions
 *   VERIFICATION      — verification decisions & evidence review
 *   TRUST_SAFETY      — sensitive-data reveals & escalation authority
 *   GEOGRAPHY         — geographic data administration
 *   PLATFORM          — platform configuration & user roles
 */
export const STAFF_READ: UserRole[] = [
  'PLATFORM_ADMIN', 'TRUST_SAFETY_LEAD', 'MODERATOR',
  'VERIFICATION_REVIEWER', 'GEO_ADMIN', 'SUPPORT_AGENT', 'ANALYST',
];
export const MODERATION: UserRole[] = ['PLATFORM_ADMIN', 'TRUST_SAFETY_LEAD', 'MODERATOR'];
export const VERIFICATION: UserRole[] = ['PLATFORM_ADMIN', 'TRUST_SAFETY_LEAD', 'VERIFICATION_REVIEWER', 'MODERATOR'];
export const TRUST_SAFETY: UserRole[] = ['PLATFORM_ADMIN', 'TRUST_SAFETY_LEAD'];
export const GEOGRAPHY: UserRole[] = ['PLATFORM_ADMIN', 'GEO_ADMIN'];
export const PLATFORM: UserRole[] = ['PLATFORM_ADMIN'];

/** Ordering used for role-grant checks — index = privilege level. */
export const ROLE_RANK: UserRole[] = [
  'USER', 'ANALYST', 'SUPPORT_AGENT', 'VERIFICATION_REVIEWER',
  'GEO_ADMIN', 'MODERATOR', 'TRUST_SAFETY_LEAD', 'PLATFORM_ADMIN', 'SUPER_ADMIN',
];
