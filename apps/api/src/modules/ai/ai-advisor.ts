/**
 * AI assistance boundary — the five advisory capabilities the platform
 * exposes to the verification engine. Every result is a SUGGESTION with
 * evidence attached; nothing in this layer ever mutates a report's
 * verificationStatus or incidentStatus, and sensitive-category reports
 * are explicitly flagged so callers know a human must decide.
 */
export interface DuplicateCandidate {
  reportId: string;
  publicRef: string;
  similarity: number;
  reason: 'SAME_MEDIA_HASH' | 'TEXT_SIMILARITY';
}

export interface TextClassification {
  suggestedCategoryKey: string | null;
  /** Subcategory keys matched within the suggested category. */
  suggestedSubcategoryKeys: string[];
  confidence: number;
  matchedTerms: string[];
}

export interface EvidenceComparison {
  evidenceId: string;
  matchesMediaHash: boolean;
  duplicateOfEvidenceId: string | null;
}

export interface SuspiciousFlag {
  code: 'HIGH_URL_DENSITY' | 'EXCESSIVE_CAPITALIZATION' | 'EXCLAMATION_ABUSE' | 'DUPLICATE_MEDIA' | 'FRESH_ACCOUNT_BURST';
  detail: string;
  severity: 'low' | 'medium' | 'high';
}

export interface LocationConsistency {
  consistent: boolean;
  detail: string;
}

export interface AiAnalysis {
  reportId: string;
  /** Sensitive categories (elections/security/emergency) — AI may only
   *  suggest here; it must never be treated as a verdict. */
  sensitive: boolean;
  duplicates: DuplicateCandidate[];
  classification: TextClassification;
  evidence: EvidenceComparison[];
  suspicious: SuspiciousFlag[];
  locationConsistency: LocationConsistency;
}

export const AI_ADVISOR = Symbol('AI_ADVISOR');

export interface AiAdvisor {
  detectDuplicates(report: AdvisorReport): Promise<DuplicateCandidate[]>;
  classifyText(report: AdvisorReport): TextClassification;
  compareEvidence(report: AdvisorReport): Promise<EvidenceComparison[]>;
  flagSuspicious(report: AdvisorReport): SuspiciousFlag[];
  checkLocationConsistency(report: AdvisorReport): Promise<LocationConsistency>;
}

/** The report shape the advisor needs — service maps Prisma rows to this. */
export interface AdvisorReport {
  id: string;
  publicRef: string;
  title: string | null;
  description: string;
  categoryKey: string | null;
  countryId: string | null;
  author: { id: string | null; createdAt: Date | null; declaredCountryId: string | null } | null;
  mediaHashes: string[];
  evidence: Array<{ id: string; sha256: string | null }>;
}
