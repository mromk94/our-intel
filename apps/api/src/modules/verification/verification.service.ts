import {
  BadRequestException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import type {
  AssessmentStance, ConfirmationType, ReviewStatus, SourceRelationship,
  VerificationReviewKind, VerificationStatus,
} from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { recordReputation } from '../../common/reputation';
import { contributionKey, recordContribution, reverseForSource, signalReciprocalValidation } from '../../common/ledger';
import { RateLimiter } from '../../common/rate-limit';
import { PrismaService } from '../../prisma/prisma.service';
import type { CursorQueryDto } from '../../common/pagination/cursor';

/** Proof value per confirmation kind — negative for conflicting accounts. */
const CONFIRMATION_WEIGHT: Record<ConfirmationType, number> = {
  FIRSTHAND_EYEWITNESS: 3,
  INDEPENDENT_OBSERVER: 2,
  SUPPORTING_EVIDENCE: 2,
  SECONDHAND_INFORMATION: 1,
  CONFLICTING_ACCOUNT: -1,
};

const SENSITIVE_CATEGORY_KEYS = new Set(['elections', 'security', 'emergency']);

const ESCALATION_PRIORITY: Record<VerificationReviewKind, number> = {
  PRIVACY_VIOLATION: 20,
  VIOLENCE: 18,
  DISPUTED_SIGNAL: 15,
  APPEAL: 12,
  SENSITIVE_CATEGORY: 10,
  AI_FLAG: 8,
  MANUAL: 5,
};

const CONFIRM_LIMIT_PER_HOUR = 30;
const APPEAL_LIMIT_PER_DAY = 3;
const ASSESS_LIMIT_PER_HOUR = 20;
const SOURCE_LIMIT_PER_HOUR = 15;
const CORROBORATION_REQUEST_LIMIT_PER_HOUR = 10;

/** Agent provenance — stamped by the caller from the credential, never input. */
export interface AgentProvenance {
  agentId?: string;
  connectionId?: string;
}

/**
 * A source URL's dedupe key — scheme/host lowercased, default ports and
 * tracking parameters stripped, trailing slash dropped. Two agents filing
 * the same article land on one row, not two.
 */
const sourceUrlKey = (raw: string): string => {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new BadRequestException('source url must be a valid absolute URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new BadRequestException('source url must be http(s)');
  }
  u.hash = '';
  const params = [...u.searchParams.entries()].filter(
    ([k]) => !/^(utm_|fbclid$|gclid$|mc_)/i.test(k),
  );
  u.search = '';
  params.sort(([a], [b]) => a.localeCompare(b)).forEach(([k, v]) => u.searchParams.append(k, v));
  return (u.origin + u.pathname + u.search).toLowerCase().replace(/\/$/, '');
};

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
  ) {}

  private async reportOr404(reportId: string) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportId), deletedAt: null },
      select: {
        id: true, publicRef: true, verificationStatus: true, authorId: true,
        countryId: true, adminAreaId: true, localityId: true,
        corroborationRequestedAt: true,
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }

  /**
   * One confirmation per user per report — the TYPE carries the proof
   * value. Re-confirming with a different type updates the single row;
   * it never inflates the count. Self-confirmation is meaningless → 403.
   *
   * Agent-filed confirmations keep the user as author and stamp
   * `viaAgentId` as provenance. An agent may only file
   * FIRSTHAND_EYEWITNESS alongside the user's own testimony (≥40 chars)
   * — an agent can never attest firsthand presence on its own word, and
   * the approval payload shows the user exactly what statement is filed.
   */
  async confirm(
    userId: string, reportIdOrRef: string,
    input: { type?: ConfirmationType; note?: string },
    provenance: AgentProvenance = {},
  ) {
    await this.limiter.assertWithin(`rl:confirm:${userId}`, CONFIRM_LIMIT_PER_HOUR, 3600);
    const report = await this.reportOr404(reportIdOrRef);
    if (report.authorId === userId) {
      throw new ForbiddenException('You cannot confirm your own report');
    }
    const type = input.type ?? 'SECONDHAND_INFORMATION';
    if (provenance.agentId && type === 'FIRSTHAND_EYEWITNESS'
      && (input.note ?? '').trim().length < 40) {
      throw new BadRequestException(
        'Eyewitness confirmation requires the user\'s own statement (≥40 chars) — an agent cannot attest firsthand presence',
      );
    }
    const weight = CONFIRMATION_WEIGHT[type];
    const confirmation = await this.prisma.intelConfirmation.upsert({
      where: { reportId_userId: { reportId: report.id, userId } },
      create: {
        reportId: report.id, userId, type, weight, note: input.note,
        viaAgentId: provenance.agentId,
      },
      update: { type, weight, note: input.note, viaAgentId: provenance.agentId },
    });
    if (type === 'CONFLICTING_ACCOUNT') {
      await this.escalate(report.id, 'DISPUTED_SIGNAL', 'Conflicting account filed — dispute review queued');
    }
    const tally = await this.confirmationTally(report.id);
    return { confirmation, tally };
  }

  async unconfirm(userId: string, reportIdOrRef: string) {
    const report = await this.reportOr404(reportIdOrRef);
    await this.prisma.intelConfirmation.deleteMany({
      where: { reportId: report.id, userId },
    });
    return { confirmed: false };
  }

  private async confirmationTally(reportId: string) {
    const rows = await this.prisma.intelConfirmation.groupBy({
      by: ['type'], where: { reportId }, _count: true, _sum: { weight: true },
    });
    return {
      total: rows.reduce((n, r) => n + r._count, 0),
      weighted: rows.reduce((n, r) => n + (r._sum.weight ?? 0), 0),
      byType: Object.fromEntries(rows.map((r) => [r.type, r._count])),
    };
  }

  // ------------------------------------------------------------------
  // the corroboration stack — agent-facing contribution channels.
  //
  // INVARIANT: nothing below writes verificationStatus, Verification-
  // Decision, reputation, contribution or rank rows. Assessments are
  // labelled AI records; sources are reviewable signals; only decide()
  // (staff-verifier path) transitions a report. CONTRADICTS inputs route
  // to the human review queue — they never flip status themselves.
  // ------------------------------------------------------------------

  /**
   * Layer 1 — record a labelled AI-assisted assessment. Always stamped
   * AI_ASSISTED_ASSESSMENT; a CONTRADICTS stance opens an AI_FLAG review
   * so a human sees the claimed contradiction (idempotent while open).
   */
  async assess(
    userId: string, reportIdOrRef: string,
    input: {
      summary: string;
      stance?: AssessmentStance;
      findings?: {
        contradictions?: string[]; missingInfo?: string[];
        relatedReportIds?: string[]; sourceHints?: string[];
      };
    },
    provenance: AgentProvenance,
  ) {
    await this.limiter.assertWithin(`rl:assess:${userId}`, ASSESS_LIMIT_PER_HOUR, 3600);
    const report = await this.reportOr404(reportIdOrRef);
    const summary = input.summary.trim();
    if (summary.length < 40) {
      throw new BadRequestException('Assessment summary must be ≥40 chars — an assertion without analysis is not an assessment');
    }
    const stance = input.stance ?? 'INCONCLUSIVE';
    const assessment = await this.prisma.agentAssessment.create({
      data: {
        reportId: report.id, userId,
        agentId: provenance.agentId!, connectionId: provenance.connectionId,
        summary, stance, findings: (input.findings ?? {}) as object,
      },
      select: {
        id: true, stance: true, summary: true, findings: true, createdAt: true,
        agent: { select: { name: true, provider: true } },
      },
    });
    let reviewId: string | null = null;
    if (stance === 'CONTRADICTS') {
      const review = await this.escalate(
        report.id, 'AI_FLAG',
        `Agent assessment ${assessment.id} claims contradiction — human review queued`,
      );
      reviewId = review.id;
    }
    return {
      label: 'AI_ASSISTED_ASSESSMENT' as const,
      assessment,
      reviewId,
      note: 'This is an AI-assisted assessment — it does not change verification status.',
    };
  }

  /** Assessments filed on a report — public transparency, newest first. */
  async listAssessments(reportIdOrRef: string) {
    const report = await this.reportOr404(reportIdOrRef);
    const items = await this.prisma.agentAssessment.findMany({
      where: { reportId: report.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true, stance: true, summary: true, findings: true, createdAt: true,
        agent: { select: { name: true, provider: true } },
        user: { select: { handle: true } },
      },
    });
    return { label: 'AI_ASSISTED_ASSESSMENT' as const, items };
  }

  /**
   * Layer 2 — file an independent source under a report. Deduped on a
   * normalized url key per report (repeat filings return the existing row
   * with `duplicate: true` rather than inflating the registry). A
   * CONTRADICTS source opens a DISPUTED_SIGNAL review — it never changes
   * status on its own.
   */
  async addSource(
    userId: string, reportIdOrRef: string,
    input: {
      url: string; publisher: string; excerpt: string;
      publishedAt?: string; relationship?: SourceRelationship;
    },
    provenance: AgentProvenance = {},
  ) {
    await this.limiter.assertWithin(`rl:source:${userId}`, SOURCE_LIMIT_PER_HOUR, 3600);
    const report = await this.reportOr404(reportIdOrRef);
    const urlKey = sourceUrlKey(input.url);
    const excerpt = input.excerpt.trim();
    if (excerpt.length < 20) {
      throw new BadRequestException('Source excerpt must be ≥20 chars — cite the relevant information, not just a link');
    }
    const publisher = input.publisher.trim();
    if (publisher.length < 2) throw new BadRequestException('Source publisher is required');
    const publishedAt = input.publishedAt ? new Date(input.publishedAt) : null;
    if (publishedAt && (Number.isNaN(publishedAt.getTime()) || publishedAt > new Date())) {
      throw new BadRequestException('publishedAt must be a valid past date');
    }
    const relationship = input.relationship ?? 'SUPPORTS';

    const existing = await this.prisma.independentSource.findUnique({
      where: { reportId_urlKey: { reportId: report.id, urlKey } },
      select: { id: true },
    });
    if (existing) {
      return { source: { id: existing.id }, duplicate: true };
    }
    const source = await this.prisma.independentSource.create({
      data: {
        reportId: report.id, submittedById: userId,
        agentId: provenance.agentId, connectionId: provenance.connectionId,
        url: input.url.trim(), urlKey, publisher, publishedAt, excerpt, relationship,
      },
      select: {
        id: true, url: true, publisher: true, publishedAt: true,
        retrievedAt: true, excerpt: true, relationship: true,
        agent: { select: { name: true } },
      },
    });
    let reviewId: string | null = null;
    if (relationship === 'CONTRADICTS') {
      const review = await this.escalate(
        report.id, 'DISPUTED_SIGNAL',
        `Independent source ${source.id} filed as CONTRADICTS — dispute review queued`,
      );
      reviewId = review.id;
    }
    return {
      source, duplicate: false, reviewId,
      note: 'A supporting source does not verify a report — official status is set only by authorized verification review.',
    };
  }

  /** Sources filed under a report — public, newest first. */
  async listSources(reportIdOrRef: string) {
    const report = await this.reportOr404(reportIdOrRef);
    const items = await this.prisma.independentSource.findMany({
      where: { reportId: report.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, url: true, publisher: true, publishedAt: true,
        retrievedAt: true, excerpt: true, relationship: true, createdAt: true,
        submittedBy: { select: { handle: true } },
        agent: { select: { name: true, provider: true } },
      },
    });
    return { items };
  }

  /**
   * Corroboration request — flag a published report as actively seeking
   * corroboration. Idempotent (first request wins); the corroboration
   * queue and report surfaces read the flag.
   */
  async requestCorroboration(userId: string, reportIdOrRef: string) {
    await this.limiter.assertWithin(`rl:corr-req:${userId}`, CORROBORATION_REQUEST_LIMIT_PER_HOUR, 3600);
    const report = await this.reportOr404(reportIdOrRef);
    if (report.verificationStatus !== 'UNVERIFIED') {
      throw new BadRequestException(`Report is ${report.verificationStatus} — corroboration requests apply to unverified reports`);
    }
    if (report.corroborationRequestedAt) {
      return { requested: true, already: true, corroborationRequestedAt: report.corroborationRequestedAt };
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.intelReport.update({
        where: { id: report.id },
        data: { corroborationRequestedAt: new Date() },
        select: { id: true, corroborationRequestedAt: true },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INTEL_REPORT', aggregateId: report.id,
          eventType: 'intel.report.corroboration_requested',
          payload: { publicRef: report.publicRef, requestedBy: userId },
        },
      });
      return row;
    });
    return { requested: true, already: false, corroborationRequestedAt: updated.corroborationRequestedAt };
  }

  /**
   * The verification audit trail — one chronological view of everything
   * that bears on this report's credibility: official decisions, human
   * reviews, confirmations (with agent provenance), independent sources
   * and labelled AI assessments. Read-only; the transparency record.
   */
  async history(reportIdOrRef: string) {
    const report = await this.reportOr404(reportIdOrRef);
    const [decisions, reviews, confirmations, sources, assessments] = await Promise.all([
      this.prisma.verificationDecision.findMany({
        where: { reportId: report.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, fromStatus: true, toStatus: true, rationale: true, createdAt: true,
          decider: { select: { handle: true, role: true } },
        },
      }),
      this.prisma.verificationReview.findMany({
        where: { reportId: report.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, kind: true, status: true, priority: true, notes: true,
          createdAt: true, resolvedAt: true,
          reviewer: { select: { handle: true } },
        },
      }),
      this.prisma.intelConfirmation.findMany({
        where: { reportId: report.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, type: true, weight: true, note: true, createdAt: true,
          user: { select: { handle: true } },
          viaAgent: { select: { name: true, provider: true } },
        },
      }),
      this.prisma.independentSource.findMany({
        where: { reportId: report.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, url: true, publisher: true, relationship: true,
          retrievedAt: true, createdAt: true,
          submittedBy: { select: { handle: true } },
          agent: { select: { name: true, provider: true } },
        },
      }),
      this.prisma.agentAssessment.findMany({
        where: { reportId: report.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, stance: true, summary: true, createdAt: true,
          agent: { select: { name: true, provider: true } },
          user: { select: { handle: true } },
        },
      }),
    ]);
    return {
      reportId: report.id,
      verificationStatus: report.verificationStatus,
      corroborationRequestedAt: report.corroborationRequestedAt,
      decisions,
      reviews,
      confirmations: confirmations.map((c) => ({
        ...c, label: c.viaAgent ? 'AI_PREPARED_HUMAN_APPROVED' : 'HUMAN',
      })),
      independentSources: sources.map((s) => ({
        ...s, label: s.agent ? 'AI_ASSISTED' : 'HUMAN',
      })),
      assessments: assessments.map((a) => ({ ...a, label: 'AI_ASSISTED_ASSESSMENT' as const })),
      note: 'Only decisions transition official status. Confirmations, sources and assessments are signals humans weigh.',
    };
  }

  /**
   * Record a verification transition — decision row + report status +
   * outbox event, atomically. DISPUTED transitions also open an
   * escalation review so a second set of eyes sees it.
   */
  async decide(userId: string, reportIdOrRef: string, toStatus: VerificationStatus, rationale: string) {
    const report = await this.reportOr404(reportIdOrRef);
    if (report.verificationStatus === toStatus) {
      throw new BadRequestException(`Report is already ${toStatus}`);
    }
    return this.prisma.$transaction(async (tx) => {
      const decision = await tx.verificationDecision.create({
        data: {
          reportId: report.id,
          decidedBy: userId,
          fromStatus: report.verificationStatus,
          toStatus,
          rationale,
        },
      });
      await tx.intelReport.update({
        where: { id: report.id },
        data: { verificationStatus: toStatus },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INTEL_REPORT',
          aggregateId: report.id,
          eventType: 'intel.report.verification_changed',
          payload: { from: report.verificationStatus, to: toStatus, decidedBy: userId },
        },
      });
      if (toStatus === 'DISPUTED') {
        await this.escalateIn(tx, report.id, 'DISPUTED_SIGNAL', 'Marked DISPUTED — secondary review queued');
      }
      // Reputation ledger — corroboration credits the report author;
      // a verify decision credits the reviewer's contribution record.
      if (report.authorId) {
        if (toStatus === 'CORROBORATED') {
          await recordReputation(tx, {
            userId: report.authorId, kind: 'CORROBORATED_REPORT',
            subjectType: 'intel_report', subjectId: report.id,
          });
          await recordContribution(tx, {
            userId: report.authorId, contributionType: 'REPORT_CORROBORATED',
            sourceType: 'intel_report', sourceId: report.id,
            countryId: report.countryId, adminAreaId: report.adminAreaId,
            localityId: report.localityId,
            quality: 'CORROBORATED',
            // Milestone-once: whichever corroboration arrives first credits
            // the author; later corroborations dedupe on the source key.
            idempotencyKey: contributionKey('REPORT_CORROBORATED', 'intel_report', report.id),
          });
        } else if (toStatus === 'VERIFIED') {
          await recordReputation(tx, {
            userId: report.authorId, kind: 'CORROBORATED_REPORT',
            subjectType: 'intel_report', subjectId: report.id, weight: 2,
          });
          await recordContribution(tx, {
            userId: report.authorId, contributionType: 'REPORT_VALIDATED',
            sourceType: 'intel_report', sourceId: report.id,
            countryId: report.countryId, adminAreaId: report.adminAreaId,
            localityId: report.localityId,
            quality: 'VALIDATED',
            idempotencyKey: contributionKey('REPORT_VALIDATED', 'intel_report', report.id),
          });
          if (userId !== report.authorId) {
            await recordReputation(tx, {
              userId, kind: 'VERIFIED_CONTRIBUTION',
              subjectType: 'intel_report', subjectId: report.id,
            });
            // The verifier's good validation is itself a contribution —
            // never awarded when validator === author (guarded above).
            await recordContribution(tx, {
              userId, contributionType: 'VALIDATION_CONFIRMED',
              sourceType: 'intel_report', sourceId: report.id,
              countryId: report.countryId, adminAreaId: report.adminAreaId,
              localityId: report.localityId,
              idempotencyKey: contributionKey('VALIDATION_CONFIRMED', 'intel_report', report.id, userId),
            });
            // Ring signal: author has confirmed the validator's reports too.
            await signalReciprocalValidation(tx, {
              validatorId: userId, authorId: report.authorId, reportId: report.id,
            });
          }
        }
      }
      // A rejected report reverses every evaluated award it produced —
      // compensating transactions; the contribution rows stay (VOIDED).
      if (toStatus === 'FALSE_OR_RETRACTED') {
        await reverseForSource(tx, {
          sourceType: 'intel_report', sourceId: report.id,
          reason: `verification:${toStatus}`,
          actorRef: userId,
        });
      }
      return decision;
    });
  }

  // ------------------------------------------------------------------
  // escalation — one open review per (report, kind); re-escalation is a
  // no-op while a review is still pending.
  // ------------------------------------------------------------------

  /** Create an escalation review if none is open for this report+kind. */
  async escalate(reportId: string, kind: VerificationReviewKind, notes: string) {
    return this.prisma.$transaction(async (tx) => this.escalateIn(tx, reportId, kind, notes));
  }

  private async escalateIn(tx: Tx, reportId: string, kind: VerificationReviewKind, notes: string) {
    const open = await tx.verificationReview.findFirst({
      where: { reportId, kind, status: 'PENDING' },
      select: { id: true },
    });
    if (open) return open;
    return tx.verificationReview.create({
      data: { reportId, kind, priority: ESCALATION_PRIORITY[kind], notes },
    });
  }

  /**
   * Called on publish — reports in elections/security/emergency get an
   * automatic review row so humans see them before volume snowballs.
   */
  async escalateIfSensitive(reportId: string) {
    const report = await this.prisma.intelReport.findUnique({
      where: { id: reportId },
      select: { id: true, category: { select: { key: true } } },
    });
    if (!report) return null;
    const key = report.category?.key ?? '';
    if (!SENSITIVE_CATEGORY_KEYS.has(key)) return null;
    return this.escalate(reportId, 'SENSITIVE_CATEGORY', `Sensitive category '${key}' — review queued`);
  }

  // ------------------------------------------------------------------
  // transparency — explain why a report carries its status
  // ------------------------------------------------------------------

  /** Plain-language status rationale — public. */
  async explain(reportIdOrRef: string) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportIdOrRef), deletedAt: null },
      select: { id: true, verificationStatus: true, incidentStatus: true },
    });
    if (!report) throw new NotFoundException('Report not found');

    const [tally, evidence, decisions, corroboration] = await Promise.all([
      this.confirmationTally(report.id),
      this.prisma.intelEvidence.groupBy({
        by: ['status'], where: { reportId: report.id }, _count: true,
      }),
      this.prisma.verificationDecision.findMany({
        where: { reportId: report.id },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          fromStatus: true, toStatus: true, rationale: true, createdAt: true,
          decider: { select: { handle: true, role: true } },
        },
      }),
      Promise.all([
        this.prisma.independentSource.groupBy({
          by: ['relationship'], where: { reportId: report.id }, _count: true,
        }),
        this.prisma.agentAssessment.count({ where: { reportId: report.id } }),
      ]),
    ]);

    const evidenceByStatus = Object.fromEntries(evidence.map((e) => [e.status, e._count]));
    const latest = decisions[0] ?? null;
    const reasons: string[] = [];
    if (latest) {
      reasons.push(`Status set to ${latest.toStatus} by a reviewer: "${latest.rationale}"`);
    }
    if (tally.total === 0) reasons.push('No community confirmations yet.');
    else {
      const c = tally.byType;
      const parts = [
        c.FIRSTHAND_EYEWITNESS ? `${c.FIRSTHAND_EYEWITNESS} firsthand eyewitness` : null,
        c.INDEPENDENT_OBSERVER ? `${c.INDEPENDENT_OBSERVER} independent observer` : null,
        c.SUPPORTING_EVIDENCE ? `${c.SUPPORTING_EVIDENCE} supporting-evidence` : null,
        c.SECONDHAND_INFORMATION ? `${c.SECONDHAND_INFORMATION} secondhand` : null,
        c.CONFLICTING_ACCOUNT ? `${c.CONFLICTING_ACCOUNT} conflicting account` : null,
      ].filter(Boolean);
      reasons.push(`${tally.total} confirmation${tally.total === 1 ? '' : 's'}: ${parts.join(', ')}.`);
      if ((c.CONFLICTING_ACCOUNT ?? 0) > 0) {
        reasons.push('Conflicting accounts exist — treat this report with caution until reviewed.');
      }
    }
    if ((evidenceByStatus.ACCEPTED ?? 0) > 0) {
      reasons.push(`${evidenceByStatus.ACCEPTED} piece${evidenceByStatus.ACCEPTED === 1 ? '' : 's'} of evidence accepted by reviewers.`);
    }
    if ((evidenceByStatus.SUBMITTED ?? 0) > 0) {
      reasons.push(`${evidenceByStatus.SUBMITTED} evidence submission${evidenceByStatus.SUBMITTED === 1 ? '' : 's'} awaiting review.`);
    }

    const [sourceRows, assessmentCount] = corroboration;
    const sources = Object.fromEntries(sourceRows.map((r) => [r.relationship, r._count]));
    if ((sources.SUPPORTS ?? 0) > 0) {
      reasons.push(`${sources.SUPPORTS} independent source${sources.SUPPORTS === 1 ? '' : 's'} filed in support — sources are signals, not verification.`);
    }
    if ((sources.CONTRADICTS ?? 0) > 0) {
      reasons.push(`${sources.CONTRADICTS} independent source${sources.CONTRADICTS === 1 ? '' : 's'} contradict this report — treat with caution until reviewed.`);
    }
    if (assessmentCount > 0) {
      reasons.push(`${assessmentCount} AI-assisted assessment${assessmentCount === 1 ? '' : 's'} on file — labelled agent analysis, never official status.`);
    }

    return {
      verificationStatus: report.verificationStatus,
      incidentStatus: report.incidentStatus,
      reasons,
      confirmations: tally,
      evidence: evidenceByStatus,
      independentSources: sources,
      aiAssessments: assessmentCount,
      decisions,
      note: 'Verification status reflects human review and evidence — never engagement counts, AI assessments or source tallies. Incident status is a separate dimension.',
    };
  }

  // ------------------------------------------------------------------
  // appeals + review queue
  // ------------------------------------------------------------------

  /** File an appeal against the current status — creates a review row. */
  async appeal(userId: string, reportIdOrRef: string, reason: string) {
    await this.limiter.assertWithin(`rl:appeal:${userId}`, APPEAL_LIMIT_PER_DAY, 86400);
    const report = await this.reportOr404(reportIdOrRef);
    const existing = await this.prisma.verificationReview.findFirst({
      where: { reportId: report.id, kind: 'APPEAL', status: 'PENDING', notes: { startsWith: `by:${userId} ` } },
      select: { id: true },
    });
    if (existing) throw new BadRequestException('You already have an open appeal on this report');
    return this.prisma.verificationReview.create({
      data: {
        reportId: report.id, kind: 'APPEAL',
        priority: ESCALATION_PRIORITY.APPEAL,
        notes: `by:${userId} ${reason}`,
      },
    });
  }

  /** Staff review queue — priority first. */
  async reviewQueue(q: CursorQueryDto & { status?: string }) {
    const status = (q.status ?? 'PENDING') as ReviewStatus;
    const items = await this.prisma.verificationReview.findMany({
      where: { status },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      take: q.limit ?? 25,
      include: {
        report: {
          select: {
            id: true, publicRef: true, title: true, verificationStatus: true,
            incidentStatus: true, category: { select: { key: true, label: true } },
          },
        },
        reviewer: { select: { handle: true } },
      },
    });
    return { items };
  }

  /** Resolve a review — records reviewer + notes; status may escalate onward. */
  async resolveReview(reviewerId: string, reviewId: string, input: { status: 'APPROVED' | 'REJECTED' | 'ESCALATED'; notes?: string }) {
    const review = await this.prisma.verificationReview.findUnique({ where: { id: reviewId } });
    if (!review) throw new NotFoundException('Review not found');
    if (review.status !== 'PENDING' && review.status !== 'ESCALATED') {
      throw new BadRequestException(`Review already ${review.status}`);
    }
    return this.prisma.verificationReview.update({
      where: { id: reviewId },
      data: {
        status: input.status, notes: input.notes ?? review.notes,
        reviewerId, resolvedAt: input.status === 'ESCALATED' ? null : new Date(),
      },
    });
  }
}

type Tx = Parameters<Parameters<PrismaService['$transaction']>[0]>[0];
