import type { UserRole } from '@prisma/client';
import { ELECTORAL, MODERATION } from '../../common/auth/staff-roles';

/**
 * The governance permission catalog — the single source of truth for what
 * each authority tier may do inside the governance module. Deliberately
 * fine-grained: holding a governance-adjacent role never implies the whole
 * catalog. @Roles(...) guards cover the endpoint tier; this catalog is the
 * service-level tier consulted when composing checks (mine(), future
 * sheriff routes, admin panels).
 *
 *   governance.read      — inspect elections/commissions/charter state
 *   election.participate — nominate, vote, challenge (eligibility separate)
 *   election.create      — schedule + configure jurisdictions & windows
 *   election.candidate   — eligibility review + disqualification
 *   election.monitor     — election oversight viewing
 *   election.tally       — recounts + result verification
 *   election.dispute     — decide challenges/disputes
 *   election.certify     — certify a frozen tally (mints commissions)
 *   election.cancel      — cancel an open election
 *   election.force_cancel— exceptional cancellation (global tier only)
 *   election.recall      — administer recall/replacement elections
 *   election.override    — exceptional global-admin intervention (void)
 *   commission.issue     — certify-mint + direct appointment
 *   commission.suspend   — halt a commission without revoking it
 *   commission.revoke    — permanently strip a commission
 *   sheriff.moderate     — exercise a commission on a moderation case
 *   oversight.view       — commissions, challenges, sheriff-action audits
 *   appeal.review        — review appeals, including sheriff-action appeals
 *   admin.override       — reverse governance decisions (sheriff actions)
 */
export type GovernancePermission =
  | 'governance.read'
  | 'election.participate'
  | 'election.create'
  | 'election.candidate'
  | 'election.monitor'
  | 'election.tally'
  | 'election.dispute'
  | 'election.certify'
  | 'election.cancel'
  | 'election.force_cancel'
  | 'election.recall'
  | 'election.override'
  | 'commission.issue'
  | 'commission.suspend'
  | 'commission.revoke'
  | 'sheriff.moderate'
  | 'oversight.view'
  | 'appeal.review'
  | 'admin.override';

/** Every role may read governance state and participate in elections. */
const EVERYONE: GovernancePermission[] = ['governance.read', 'election.participate'];

/** Electoral administration — full election lifecycle except exceptional cancellation (global tier). */
const ELECTORAL_PERMS: GovernancePermission[] = [
  'election.create', 'election.candidate', 'election.monitor', 'election.tally',
  'election.dispute', 'election.certify', 'election.cancel', 'election.recall',
  'commission.issue', 'commission.suspend', 'commission.revoke',
];

/** Role → role-derived permissions. SUPER_ADMIN is resolved separately. */
const ROLE_PERMISSIONS: Record<UserRole, GovernancePermission[]> = {
  USER: [...EVERYONE],
  ANALYST: [...EVERYONE],
  SUPPORT_AGENT: [...EVERYONE],
  VERIFICATION_REVIEWER: [...EVERYONE],
  GEO_ADMIN: [...EVERYONE],
  MODERATOR: [...EVERYONE, 'appeal.review', 'admin.override', 'election.monitor'],
  TRUST_SAFETY_LEAD: [...EVERYONE, 'appeal.review', 'admin.override', 'election.monitor'],
  ELECTORAL_ADMIN: [
    ...EVERYONE,
    ...ELECTORAL_PERMS,
    'oversight.view',
    'appeal.review',
    'admin.override',
  ],
  PLATFORM_ADMIN: [
    ...EVERYONE,
    ...ELECTORAL_PERMS,
    'election.force_cancel',
    'election.override',
    'oversight.view',
    'appeal.review',
    'admin.override',
  ],
  SUPER_ADMIN: [
    ...EVERYONE,
    ...ELECTORAL_PERMS,
    'election.force_cancel',
    'election.override',
    'oversight.view',
    'appeal.review',
    'admin.override',
  ],
};

/**
 * Resolve the caller's governance permissions. `sheriff.moderate` is never
 * role-derived — it exists only while an ACTIVE commission exists.
 * `override`/`appeal.review` for sheriff-track decisions additionally
 * require the ELECTORAL/MODERATION sets (see sheriffAction reversal).
 */
export function governancePermissionsFor(
  role: UserRole,
  activeCommissionCount = 0,
): Set<GovernancePermission> {
  const perms = new Set(ROLE_PERMISSIONS[role] ?? EVERYONE);
  if (activeCommissionCount > 0) perms.add('sheriff.moderate');
  return perms;
}

export function hasGovernancePermission(
  role: UserRole,
  activeCommissionCount: number,
  permission: GovernancePermission,
): boolean {
  return governancePermissionsFor(role, activeCommissionCount).has(permission);
}

/**
 * Charter policies a sheriff action must satisfy — the registry makes the
 * constitution executable. If any of these keys is missing or not ACTIVE
 * (charter retired/superseded without re-registration), sheriff authority
 * fails closed.
 */
export const SHERIFF_REQUIRED_POLICIES = [
  'sheriff.active_commission_only',
  'sheriff.jurisdiction_bound',
  'sheriff.no_staff_targets',
  'sheriff.no_diplomat_targets',
  'sheriff.no_self_actions',
] as const;

/** Sheriff-action reversal / oversight — ELECTORAL ∪ MODERATION. */
export const SHERIFF_OVERSIGHT: UserRole[] = [...new Set([...ELECTORAL, ...MODERATION])];

/**
 * The moderation-tool subset a sheriff commission unlocks — Article VI's
 * "limited powers" made executable. Account-level sanctions
 * (ACCOUNT_SUSPENSION/ACCOUNT_BAN) and REINSTATEMENT remain staff-tier;
 * a sheriff's hardest tool is a scoped ACCOUNT_RESTRICTION.
 */
export const SHERIFF_ACTION_KINDS = [
  'NOTE',
  'WARNING',
  'ESCALATION',
  'CONTENT_REMOVAL',
  'VISIBILITY_RESTRICTION',
  'ACCOUNT_RESTRICTION',
] as const;
export type SheriffActionKind = (typeof SHERIFF_ACTION_KINDS)[number];

/**
 * Graduated enforcement ladder (PROMPT 14) — the action whitelist maps
 * onto the five charter levels; level numbers surface in the act UI.
 */
export const SHERIFF_ENFORCEMENT_LEVELS: Record<SheriffActionKind, number> = {
  NOTE: 1,                    // community guidance
  WARNING: 2,                 // formal warning
  VISIBILITY_RESTRICTION: 3,  // content visibility restriction
  CONTENT_REMOVAL: 3,         // content removal
  ACCOUNT_RESTRICTION: 4,     // temporary community-scoped participation restriction
  ESCALATION: 5,              // administrative referral
};

/**
 * Mass-enforcement brakes — a compromised or runaway commission can't
 * carpet its jurisdiction. Rolling window, per commission, counted from
 * the SheriffAction ledger so preserved rows (incl. reversed) still count.
 */
export const SHERIFF_RATE_LIMIT = {
  windowMinutes: 60,
  maxActions: 25,
} as const;

/**
 * Duration guardrails for sheriff-imposed restrictions: expiry is
 * mandatory (enforced in SheriffService.act) and capped — a "temporary"
   community restriction can never outrun this ceiling. Nothing extends
 * automatically; a follow-up restriction is a new audited action.
 */
export const SHERIFF_MAX_RESTRICTION_DAYS = 30;
