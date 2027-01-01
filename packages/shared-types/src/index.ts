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

/** Account roles — authorization boundary in the API. */
export const UserRole = {
  User: 'USER',
  Moderator: 'MODERATOR',
  Admin: 'ADMIN',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const UserStatus = {
  Active: 'ACTIVE',
  Suspended: 'SUSPENDED',
  Deleted: 'DELETED',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const MediaKind = {
  Image: 'IMAGE',
  Video: 'VIDEO',
  Audio: 'AUDIO',
  Document: 'DOCUMENT',
} as const;
export type MediaKind = (typeof MediaKind)[keyof typeof MediaKind];

export const EvidenceStatus = {
  Submitted: 'SUBMITTED',
  Accepted: 'ACCEPTED',
  Rejected: 'REJECTED',
} as const;
export type EvidenceStatus = (typeof EvidenceStatus)[keyof typeof EvidenceStatus];

export const ReactionKind = {
  Upvote: 'UPVOTE',
  Support: 'SUPPORT',
  Insightful: 'INSIGHTFUL',
  Urgent: 'URGENT',
} as const;
export type ReactionKind = (typeof ReactionKind)[keyof typeof ReactionKind];

export const CommentStatus = {
  Visible: 'VISIBLE',
  Hidden: 'HIDDEN',
  Removed: 'REMOVED',
} as const;
export type CommentStatus = (typeof CommentStatus)[keyof typeof CommentStatus];

export const CollectionKind = {
  Saved: 'SAVED',
  Custom: 'CUSTOM',
  Watch: 'WATCH',
} as const;
export type CollectionKind = (typeof CollectionKind)[keyof typeof CollectionKind];

export const ModerationCaseStatus = {
  Open: 'OPEN',
  Triaged: 'TRIAGED',
  Resolved: 'RESOLVED',
  Dismissed: 'DISMISSED',
} as const;
export type ModerationCaseStatus =
  (typeof ModerationCaseStatus)[keyof typeof ModerationCaseStatus];

export const ModerationActionKind = {
  Note: 'NOTE',
  Warning: 'WARNING',
  ContentRemoval: 'CONTENT_REMOVAL',
  AccountSuspension: 'ACCOUNT_SUSPENSION',
  AccountBan: 'ACCOUNT_BAN',
} as const;
export type ModerationActionKind =
  (typeof ModerationActionKind)[keyof typeof ModerationActionKind];

export const ContentReportReason = {
  FalseInformation: 'FALSE_INFORMATION',
  Spam: 'SPAM',
  Harassment: 'HARASSMENT',
  Violence: 'VIOLENCE',
  Privacy: 'PRIVACY',
  Other: 'OTHER',
} as const;
export type ContentReportReason =
  (typeof ContentReportReason)[keyof typeof ContentReportReason];

/** Moderation/notification target — which entity a flag points at. */
export const TargetType = {
  Report: 'REPORT',
  Comment: 'COMMENT',
  Incident: 'INCIDENT',
  User: 'USER',
  Media: 'MEDIA',
} as const;
export type TargetType = (typeof TargetType)[keyof typeof TargetType];

export const NotificationKind = {
  ReportUpdate: 'REPORT_UPDATE',
  Confirmation: 'CONFIRMATION',
  Comment: 'COMMENT',
  Follow: 'FOLLOW',
  System: 'SYSTEM',
  Incident: 'INCIDENT',
} as const;
export type NotificationKind = (typeof NotificationKind)[keyof typeof NotificationKind];

export const LocalityKind = {
  City: 'CITY',
  Town: 'TOWN',
  Village: 'VILLAGE',
  District: 'DISTRICT',
  Neighbourhood: 'NEIGHBOURHOOD',
} as const;
export type LocalityKind = (typeof LocalityKind)[keyof typeof LocalityKind];

export const GeoTargetType = {
  Country: 'COUNTRY',
  AdminArea: 'ADMIN_AREA',
  Locality: 'LOCALITY',
  Landmark: 'LANDMARK',
} as const;
export type GeoTargetType = (typeof GeoTargetType)[keyof typeof GeoTargetType];

export const ReviewStatus = {
  Pending: 'PENDING',
  Approved: 'APPROVED',
  Rejected: 'REJECTED',
  Escalated: 'ESCALATED',
} as const;
export type ReviewStatus = (typeof ReviewStatus)[keyof typeof ReviewStatus];

export const VerificationTokenKind = {
  EmailVerify: 'EMAIL_VERIFY',
  PhoneVerify: 'PHONE_VERIFY',
  PasswordReset: 'PASSWORD_RESET',
} as const;
export type VerificationTokenKind = (typeof VerificationTokenKind)[keyof typeof VerificationTokenKind];

/** Residency tiers for the diplomatic access layer — ordered weakest→strongest. */
export const ResidencyLevel = {
  Undeclared: 'UNDECLARED',
  Tourist: 'TOURIST',
  Resident: 'RESIDENT',
  Citizen: 'CITIZEN',
  Diplomat: 'DIPLOMAT',
} as const;
export type ResidencyLevel = (typeof ResidencyLevel)[keyof typeof ResidencyLevel];

export const ReputationEventKind = {
  OriginalReport: 'ORIGINAL_REPORT',
  EvidenceContribution: 'EVIDENCE_CONTRIBUTION',
  CorroboratedReport: 'CORROBORATED_REPORT',
  VerifiedContribution: 'VERIFIED_CONTRIBUTION',
  Correction: 'CORRECTION',
  ModerationAction: 'MODERATION_ACTION',
} as const;
export type ReputationEventKind = (typeof ReputationEventKind)[keyof typeof ReputationEventKind];

/** Runtime environments. */
export type AppEnvironment = 'development' | 'staging' | 'production';
