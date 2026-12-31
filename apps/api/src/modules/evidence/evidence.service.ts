import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { EvidenceStatus, MediaKind } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { recordReputation } from '../../common/reputation';
import { RateLimiter } from '../../common/rate-limit';
import { PrismaService } from '../../prisma/prisma.service';

export interface SubmitEvidenceInput {
  kind: MediaKind;
  url: string;
  note?: string;
  /** Provenance — populated when the file came through the media pipeline. */
  storageKey?: string;
  mimeType?: string;
  byteSize?: number;
  sha256?: string;
}

const EVIDENCE_LIMIT_PER_HOUR = 10;

@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Submit evidence — provenance fields ride along. A sha256 matching an
   * existing submission on the same report is flagged, never silently
   * deduplicated: repeated submissions stay in the audit trail.
   */
  async submit(submitterId: string, reportIdOrRef: string, dto: SubmitEvidenceInput) {
    await this.limiter.assertWithin(`rl:evidence:${submitterId}`, EVIDENCE_LIMIT_PER_HOUR, 3600);
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportIdOrRef), deletedAt: null },
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');

    let duplicateOf: string | null = null;
    if (dto.sha256) {
      const prior = await this.prisma.intelEvidence.findFirst({
        where: { reportId: report.id, sha256: dto.sha256 },
        select: { id: true },
      });
      duplicateOf = prior?.id ?? null;
    }

    const evidence = await this.prisma.$transaction(async (tx) => {
      const row = await tx.intelEvidence.create({
        data: {
          reportId: report.id, submitterId,
          kind: dto.kind, url: dto.url, note: dto.note,
          storageKey: dto.storageKey, mimeType: dto.mimeType,
          byteSize: dto.byteSize, sha256: dto.sha256,
        },
      });
      await recordReputation(tx, {
        userId: submitterId, kind: 'EVIDENCE_CONTRIBUTION',
        subjectType: 'intel_report', subjectId: report.id,
      });
      return row;
    });
    return { evidence, duplicateOf };
  }

  async listForReport(reportIdOrRef: string) {
    const report = await this.prisma.intelReport.findFirst({
      where: idOrPublicRef(reportIdOrRef),
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    return this.prisma.intelEvidence.findMany({
      where: { reportId: report.id, status: { not: 'REJECTED' } },
      orderBy: { createdAt: 'asc' },
      include: {
        submitter: { select: { handle: true } },
        reviews: { orderBy: { createdAt: 'desc' }, take: 3, include: { reviewer: { select: { handle: true } } } },
      },
    });
  }

  /**
   * Reviewer disposition — the review row is append-only; only the
   * evidence's current status changes. Provenance is preserved.
   */
  async review(reviewerId: string, evidenceId: string, input: { status: 'ACCEPTED' | 'REJECTED' | 'SUBMITTED'; notes?: string }) {
    const evidence = await this.prisma.intelEvidence.findUnique({
      where: { id: evidenceId },
      select: { id: true, status: true, reportId: true },
    });
    if (!evidence) throw new NotFoundException('Evidence not found');
    if (evidence.status === input.status) {
      throw new BadRequestException(`Evidence is already ${input.status}`);
    }
    return this.prisma.$transaction(async (tx) => {
      const review = await tx.evidenceReview.create({
        data: {
          evidenceId, reviewerId,
          fromStatus: evidence.status, toStatus: input.status as EvidenceStatus,
          notes: input.notes,
        },
      });
      await tx.intelEvidence.update({
        where: { id: evidenceId },
        data: { status: input.status as EvidenceStatus },
      });
      await tx.auditLog.create({
        data: {
          actorId: reviewerId,
          action: `evidence.${input.status.toLowerCase()}`,
          targetType: 'REPORT',
          targetId: evidence.reportId,
          metadata: { evidenceId, from: evidence.status, to: input.status },
        },
      });
      return review;
    });
  }

  /** Full review trail for a piece of evidence — provenance on display. */
  async history(evidenceId: string) {
    const evidence = await this.prisma.intelEvidence.findUnique({
      where: { id: evidenceId },
      select: { id: true },
    });
    if (!evidence) throw new NotFoundException('Evidence not found');
    return this.prisma.evidenceReview.findMany({
      where: { evidenceId },
      orderBy: { createdAt: 'asc' },
      include: { reviewer: { select: { handle: true } } },
    });
  }
}
