import type { UserRole } from '@prisma/client';

/**
 * Role sets for @Roles(...) — backend-enforced permission groups.
 * SUPER_ADMIN bypasses every check inside RolesGuard, so it is never listed
 * in a guard set — but service-level role checks DO see it, so the
 * purpose-specific sets below include it explicitly.
 *
 *   STAFF_READ        — any operational staff incl. read-only ANALYST
 *   MODERATION        — content moderation + account actions
 *   VERIFICATION      — verification decisions & evidence review
 *   TRUST_SAFETY      — sensitive-data reveals & escalation authority
 *   GEOGRAPHY         — geographic data administration
 *   PLATFORM          — platform configuration & user roles
 *   ELECTORAL         — community elections: schedule, certify, commission
 *                       sheriffs (ELECTORAL_ADMIN joins NOTHING else)
 *
 * Purpose-specific service sets (replace broad `role !== 'USER'` checks):
 *   CONTENT_STAFF         — may correct others' reports / clips / attach media
 *   LIVE_STAFF            — exempt from verified-only broadcast gates
 *   DIPLOMATIC_COVERAGE   — staff regional access (restricted-country data)
 * Electoral staff hold NONE of these — their mandate is elections only.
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
export const ELECTORAL: UserRole[] = ['PLATFORM_ADMIN', 'ELECTORAL_ADMIN'];

/** Service-level checks — same membership today, kept separate by purpose. */
export const CONTENT_STAFF: UserRole[] = [...STAFF_READ, 'SUPER_ADMIN'];
export const LIVE_STAFF: UserRole[] = [...STAFF_READ, 'SUPER_ADMIN'];
export const DIPLOMATIC_COVERAGE: UserRole[] = [...STAFF_READ, 'SUPER_ADMIN'];

/** Ordering used for role-grant checks — index = privilege level. */
export const ROLE_RANK: UserRole[] = [
  'USER', 'ANALYST', 'SUPPORT_AGENT', 'VERIFICATION_REVIEWER',
  'GEO_ADMIN', 'MODERATOR', 'TRUST_SAFETY_LEAD', 'ELECTORAL_ADMIN',
  'PLATFORM_ADMIN', 'SUPER_ADMIN',
];
