import type { ConnectPermissionLevel } from '@prisma/client';

/**
 * CONNECT scope registry — the single enumeration of what an agent may
 * ever be granted. A permission key not listed here does not exist: the
 * delegation engine refuses unknown keys, so scope creep is impossible
 * by construction.
 *
 * `approvalRequired` marks the default for EXECUTE-class actions —
 * requests for them still create ConnectApproval rows the user decides.
 */
export interface ConnectScopeDef {
  level: ConnectPermissionLevel;
  approvalRequired: boolean;
  description: string;
}

export const CONNECT_SCOPES: Record<string, ConnectScopeDef> = {
  'profile:read': { level: 'READ', approvalRequired: false, description: 'Read the delegating user\'s public civic profile' },
  'intel:read': { level: 'READ', approvalRequired: false, description: 'Read reports the user can see' },
  'feed:read': { level: 'READ', approvalRequired: false, description: 'Read the user\'s personalized feed' },
  'map:read': { level: 'READ', approvalRequired: false, description: 'Read map layers and incident geography' },
  'search:read': { level: 'READ', approvalRequired: false, description: 'Search reports, places and people' },
  'notifications:read': { level: 'READ', approvalRequired: false, description: 'Read the user\'s notifications' },
  'intel:draft': { level: 'WRITE', approvalRequired: false, description: 'Create and edit report drafts (nothing publishes)' },
  'intel:comment': { level: 'WRITE', approvalRequired: true, description: 'Comment on reports — each call needs approval' },
  'intel:evidence': { level: 'WRITE', approvalRequired: true, description: 'Attach evidence to reports — each call needs approval' },
  'tasks:manage': { level: 'WRITE', approvalRequired: false, description: 'Create and manage the connection\'s own tasks' },
  'webhooks:manage': { level: 'WRITE', approvalRequired: false, description: 'Manage the connection\'s webhook subscriptions' },
  'intel:publish': { level: 'EXECUTE', approvalRequired: true, description: 'Publish a report under the user\'s name — always approved per call' },
  'intel:validate': { level: 'EXECUTE', approvalRequired: true, description: 'Submit validation decisions — always approved per call' },
  'intel:corroborate': { level: 'EXECUTE', approvalRequired: true, description: 'Corroborate reports — always approved per call' },
};

export const isKnownScope = (key: string): boolean => key in CONNECT_SCOPES;
export const scopeDef = (key: string): ConnectScopeDef | undefined => CONNECT_SCOPES[key];

/** Access/refresh token shapes — hashed before they touch the DB. */
export const ACCESS_TOKEN_PREFIX = 'oi_at_';
export const REFRESH_TOKEN_PREFIX = 'oi_rt_';
export const AGENT_CLIENT_PREFIX = 'agt_';

/** Credential lifetimes. */
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1h
export const REFRESH_TOKEN_TTL_MS = 30 * 86_400_000; // 30d
