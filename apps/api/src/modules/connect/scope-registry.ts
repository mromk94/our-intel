import type { ConnectPermissionLevel } from '@prisma/client';

/**
 * CONNECT scope registry — the single enumeration of what an agent may
 * ever be granted. A permission key not listed here (or reachable through
 * a legacy alias) does not exist: the delegation engine refuses unknown
 * keys, so scope creep is impossible by construction.
 *
 * Risk tiers (the approval ladder):
 *   AUTO        — low-risk; performs without per-call confirmation.
 *   APPROVAL    — writes that carry the user's name; each call raises a
 *                 ConnectApproval the user decides.
 *   RESTRICTED  — high-consequence actions; approval is ALWAYS required
 *                 and cannot be relaxed — not by presets, not by edits.
 *
 * `level` is the data-sensitivity class persisted on permission rows;
 * `tier` is the runtime approval floor. Presets are named bundles — they
 * can only grant or widen, never lower a scope's floor.
 */
export type ConnectRiskTier = 'AUTO' | 'APPROVAL' | 'RESTRICTED';

export interface ConnectScopeDef {
  level: ConnectPermissionLevel;
  tier: ConnectRiskTier;
  /** The floor — users and presets may raise it, never lower it. */
  approvalRequired: boolean;
  description: string;
}

const def = (
  level: ConnectPermissionLevel,
  tier: ConnectRiskTier,
  description: string,
): ConnectScopeDef => ({ level, tier, approvalRequired: tier !== 'AUTO', description });

export const CONNECT_SCOPES: Record<string, ConnectScopeDef> = {
  // ---- identity + consumption (automatic) ----
  'profile:read':         def('READ', 'AUTO', 'Read the delegating user\'s public civic profile'),
  'intel:read':           def('READ', 'AUTO', 'Read reports the user can see'),
  'intel:search':         def('READ', 'AUTO', 'Search reports, places and people'),
  'intel:research':       def('READ', 'AUTO', 'Investigate — related reports, historical search, location research'),
  'feed:read':            def('READ', 'AUTO', 'Read the user\'s personalized feed'),
  'reports:read':         def('READ', 'AUTO', 'Read full report detail and verification statuses'),
  'comments:read':        def('READ', 'AUTO', 'Read discussion threads on reports'),
  'locations:read':       def('READ', 'AUTO', 'Read map layers, incident geography and authorized saved locations'),
  'routes:read':          def('READ', 'AUTO', 'Read the user\'s saved route corridors'),
  'routes:analyze':       def('READ', 'AUTO', 'Corridor intelligence — reports along a route, classified'),
  'notifications:receive':def('READ', 'AUTO', 'Receive the user\'s notification stream'),
  'collections:read':     def('READ', 'AUTO', 'Read the user\'s own intelligence collections'),
  'collections:create':   def('WRITE', 'AUTO', 'Create private intelligence collections'),
  'collections:update':   def('WRITE', 'AUTO', 'Update the user\'s collections'),
  'collections:share':    def('WRITE', 'APPROVAL', 'Grant other members access to a collection — carries the user\'s name'),
  'memory:read':          def('READ', 'AUTO', 'Read the user\'s personal intel memory — places, routes, topics, preferences (never precise-location entries)'),
  'memory:write':         def('WRITE', 'AUTO', 'Save and edit the user\'s personal intel memory entries'),
  'memory:forget':        def('WRITE', 'APPROVAL', 'Delete the user\'s memory entries — destructive, approval-gated'),
  'memory:precise':       def('READ', 'APPROVAL', 'Precise-location memory — separately authorized; reading or writing coordinate-bearing entries needs this grant'),
  'collab:coordinate':    def('WRITE', 'AUTO', 'Open collaborations and delegate bounded sub-tasks to other connected agents — capped depth and task counts'),
  'collab:participate':   def('WRITE', 'AUTO', 'Join collaborations — receive delegated sub-tasks, work them under this connection\'s own scopes, report results'),
  'bookmarks:create':     def('WRITE', 'AUTO', 'Bookmark reports for the user'),
  'reactions:create':     def('WRITE', 'AUTO', 'Like and react to reports'),
  'locations:follow':     def('WRITE', 'AUTO', 'Follow locations for the user'),
  'topics:follow':        def('WRITE', 'AUTO', 'Follow topics for the user'),
  'accounts:follow':      def('WRITE', 'AUTO', 'Follow accounts for the user'),
  'tasks:create':         def('WRITE', 'AUTO', 'Queue background tasks on this connection'),
  'tasks:manage':         def('WRITE', 'AUTO', 'Manage the connection\'s own tasks'),

  'verification:assess':  def('WRITE', 'AUTO', 'Record labelled AI-assisted assessments — never affects official status'),
  // ---- community voice (approval) ----
  'comments:create':      def('WRITE', 'APPROVAL', 'Comment on reports — each call needs approval'),
  'reports:evidence':     def('WRITE', 'APPROVAL', 'Attach evidence to reports — each call needs approval'),
  'verification:sources': def('WRITE', 'APPROVAL', 'File independent sources on reports — each call needs approval'),
  'reports:corroborate':  def('EXECUTE', 'APPROVAL', 'Corroborate or validate reports — each call needs approval'),
  'reports:confirm-eyewitness': def('EXECUTE', 'APPROVAL', 'Confirm eyewitness status on reports — each call needs approval'),
  'routes:monitor':       def('WRITE', 'APPROVAL', 'Set up standing route/area monitoring — the user confirms the watch'),
  'routines:manage':      def('WRITE', 'APPROVAL', 'Create, edit or delete standing intelligence routines — the user confirms each change'),
  'locations:precise':    def('READ', 'APPROVAL', 'Raw coordinates — precise location access for the user\'s own endpoints — each call needs approval'),

  // ---- the user's name + data egress (restricted — approval can never be removed) ----
  'reports:create':       def('EXECUTE', 'RESTRICTED', 'Prepare and submit reports under the user\'s name — always approved per call'),
  'reports:update':       def('EXECUTE', 'RESTRICTED', 'Submit updates to existing reports — always approved per call'),
  'webhooks:manage':      def('WRITE', 'RESTRICTED', 'Manage webhook subscriptions — outbound data delivery, always approved'),
  'webhooks:read':        def('READ', 'AUTO', 'Inspect webhook subscriptions and delivery history'),
};

/**
 * Legacy keys from the initial CONNECT registry — they resolve to the
 * canonical taxonomy so existing grants keep working. New permission
 * rows are always written under canonical keys.
 */
export const SCOPE_ALIASES: Record<string, string> = {
  'search:read':         'intel:search',
  'map:read':            'locations:read',
  'notifications:read':  'notifications:receive',
  'intel:comment':       'comments:create',
  'intel:draft':         'reports:create',
  'intel:publish':       'reports:create',
  'intel:corroborate':   'reports:corroborate',
  'intel:validate':      'reports:corroborate',
  'intel:evidence':      'reports:evidence',
};

/** Resolve an alias (or already-canonical key) to its canonical scope. */
export const canonicalScope = (key: string): string => SCOPE_ALIASES[key] ?? key;

export const isKnownScope = (key: string): boolean => canonicalScope(key) in CONNECT_SCOPES;
export const scopeDef = (key: string): ConnectScopeDef | undefined => CONNECT_SCOPES[canonicalScope(key)];

/** Canonicalize + dedupe a scope list — unknown keys fail at validation before this runs. */
export const canonicalScopes = (keys: string[]): string[] => [...new Set(keys.map(canonicalScope))];

// ------------------------------------------------------------------
// permission presets — named bundles a user can apply in one step.
// Applying a preset only ever grants: it never disables a scope the
// user enabled, never lowers an approval floor, never strips a scope
// outside the preset.
// ------------------------------------------------------------------

export interface ConnectPreset {
  key: string;
  name: string;
  description: string;
  /** Preset whose scopes this one builds on (inheritance chain). */
  extends?: string;
  scopes: string[];
  /** Personal agent — the user picks every scope individually. */
  custom?: boolean;
}

export const CONNECT_PRESETS: ConnectPreset[] = [
  {
    key: 'observer',
    name: 'Observer',
    description: 'Watches and summarizes — searches reports, reads incidents, verification statuses and location intelligence. Can never like, comment, submit or touch the account.',
    scopes: ['profile:read', 'intel:read', 'intel:search', 'feed:read', 'reports:read', 'comments:read', 'locations:read'],
  },
  {
    key: 'research_assistant',
    name: 'Research assistant',
    description: 'Everything Observer does, plus investigation — related reports, historical search, and private intelligence collections.',
    extends: 'observer',
    scopes: ['intel:research', 'collections:read', 'collections:create', 'collections:update', 'routes:read', 'routes:analyze', 'memory:read', 'memory:write', 'collab:coordinate', 'collab:participate'],
  },
  {
    key: 'community_assistant',
    name: 'Community assistant',
    description: 'Everything Research does, plus community presence — likes, bookmarks, follows, and comments submitted under your approval rules.',
    extends: 'research_assistant',
    scopes: ['reactions:create', 'bookmarks:create', 'comments:create', 'locations:follow', 'topics:follow', 'accounts:follow'],
  },
  {
    key: 'reporting_assistant',
    name: 'Reporting assistant',
    description: 'Everything Research does, plus reporting — prepares reports and evidence, corroborates, files labelled assessments and sources, and submits only after your confirmation.',
    extends: 'research_assistant',
    scopes: ['reports:create', 'reports:update', 'reports:evidence', 'reports:corroborate', 'reports:confirm-eyewitness', 'verification:assess', 'verification:sources'],
  },
  {
    key: 'personal_intel_agent',
    name: 'Personal intel agent',
    description: 'Full delegation — pick every capability individually: research, community, reporting, route monitoring, scheduled tasks, notifications and approved background workflows.',
    scopes: Object.keys(CONNECT_SCOPES),
    custom: true,
  },
];

const presetByKey = (key: string) => CONNECT_PRESETS.find((p) => p.key === key);

/** Resolve a preset to its full scope set by walking the extends chain. */
export const presetScopes = (key: string): string[] => {
  const preset = presetByKey(key);
  if (!preset) return [];
  const inherited = preset.extends ? presetScopes(preset.extends) : [];
  return [...new Set([...inherited, ...preset.scopes])].filter(isKnownScope).map(canonicalScope);
};

/** Access/refresh token shapes — hashed before they touch the DB. */
export const ACCESS_TOKEN_PREFIX = 'oi_at_';
export const REFRESH_TOKEN_PREFIX = 'oi_rt_';
export const AGENT_CLIENT_PREFIX = 'agt_';

/** Credential lifetimes. */
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1h
export const REFRESH_TOKEN_TTL_MS = 30 * 86_400_000; // 30d
