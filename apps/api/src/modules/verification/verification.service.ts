import {
  BadRequestException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import type {
  ConfirmationType, ReviewStatus, VerificationReviewKind, VerificationStatus,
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
        id: true, verificationStatus: true, authorId: true,
        countryId: true, adminAreaId: true, localityId: true,
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }

  /**
   * One confirmation per user per report — the TYPE carries the proof
   * value. Re-confirming with a different type updates the single row;
   * it never inflates the count. Self-confirmation is meaningless → 403.
   */
  async confirm(userId: string, reportIdOrRef: string, input: { type?: ConfirmationType; note?: string }) {
    await this.limiter.assertWithin(`rl:confirm:${userId}`, CONFIRM_LIMIT_PER_HOUR, 3600);
    const report = await this.reportOr404(reportIdOrRef);
    if (report.authorId === userId) {
      throw new ForbiddenException('You cannot confirm your own report');
    }
    const type = input.type ?? 'SECONDHAND_INFORMATION';
    const weight = CONFIRMATION_WEIGHT[type];
    const confirmation = await this.prisma.intelConfirmation.upsert({
      where: { reportId_userId: { reportId: report.id, userId } },
      create: { reportId: report.id, userId, type, weight, note: input.note },
      update: { type, weight, note: input.note },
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

    const [tally, evidence, decisions] = await Promise.all([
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

    return {
      verificationStatus: report.verificationStatus,
      incidentStatus: report.incidentStatus,
      reasons,
      confirmations: tally,
      evidence: evidenceByStatus,
      decisions,
      note: 'Verification status reflects human review and evidence — never engagement counts. Incident status is a separate dimension.',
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
