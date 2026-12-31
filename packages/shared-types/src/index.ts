/**
 * Shared domain types for OUR INTEL.
 *
 * These types describe platform concepts that cross service boundaries.
 * Enums here mirror the database enums defined in Prompt 04 — keep them in
 * sync; the database is the source of truth.
 */

/** Report types — these are NOT categories (see intel taxonomy in Prompt 07). */
export const IntelReportType = {
  Observation: 'OBSERVATION',
  Incident: 'INCIDENT',
  Announcement: 'ANNOUNCEMENT',
  Intelligence: 'INTELLIGENCE',
  Request: 'REQUEST',
} as const;
export type IntelReportType = (typeof IntelReportType)[keyof typeof IntelReportType];

/** Verification dimension — never merge with incident status. */
export const VerificationStatus = {
  Unverified: 'UNVERIFIED',
  Corroborated: 'CORROBORATED',
  Verified: 'VERIFIED',
  Disputed: 'DISPUTED',
  FalseOrRetracted: 'FALSE_OR_RETRACTED',
} as const;
export type VerificationStatus =
  (typeof VerificationStatus)[keyof typeof VerificationStatus];

/** Incident lifecycle dimension — independent of verification status. */
export const IncidentStatus = {
  Unknown: 'UNKNOWN',
  Developing: 'DEVELOPING',
  Active: 'ACTIVE',
  Resolved: 'RESOLVED',
  Closed: 'CLOSED',
} as const;
export type IncidentStatus = (typeof IncidentStatus)[keyof typeof IncidentStatus];

/** Report lifecycle. */
export const IntelReportLifecycle = {
  Draft: 'DRAFT',
  Published: 'PUBLISHED',
  Updated: 'UPDATED',
  Corrected: 'CORRECTED',
  Retracted: 'RETRACTED',
  Removed: 'REMOVED',
} as const;
export type IntelReportLifecycle =
  (typeof IntelReportLifecycle)[keyof typeof IntelReportLifecycle];

/** Content visibility. */
export const Visibility = {
  Public: 'PUBLIC',
  FollowersOnly: 'FOLLOWERS_ONLY',
  Restricted: 'RESTRICTED',
} as const;
export type Visibility = (typeof Visibility)[keyof typeof Visibility];

/** Runtime environments. */
export type AppEnvironment = 'development' | 'staging' | 'production';
