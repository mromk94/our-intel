import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { VerificationStatus } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { recordReputation } from '../../common/reputation';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class VerificationService {
  constructor(private readonly prisma: PrismaService) {}

  private async reportOr404(reportId: string) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportId), deletedAt: null },
      select: { id: true, verificationStatus: true, authorId: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }

  /** One confirmation per user per report — upsert keeps it idempotent. */
  async confirm(userId: string, reportIdOrRef: string) {
    const report = await this.reportOr404(reportIdOrRef);
    const confirmation = await this.prisma.intelConfirmation.upsert({
      where: { reportId_userId: { reportId: report.id, userId } },
      create: { reportId: report.id, userId },
      update: {},
    });
    const count = await this.prisma.intelConfirmation.count({ where: { reportId: report.id } });
    return { confirmation, confirmations: count };
  }

  async unconfirm(userId: string, reportIdOrRef: string) {
    const report = await this.reportOr404(reportIdOrRef);
    await this.prisma.intelConfirmation.deleteMany({
      where: { reportId: report.id, userId },
    });
    return { confirmed: false };
  }

  /**
   * Record a verification transition — decision row + report status +
   * outbox event, atomically. Transitions must actually change state.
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
      // Reputation ledger — corroboration credits the report author;
      // a verify decision credits the reviewer's contribution record.
      if (report.authorId) {
        if (toStatus === 'CORROBORATED') {
          await recordReputation(tx, {
            userId: report.authorId, kind: 'CORROBORATED_REPORT',
            subjectType: 'intel_report', subjectId: report.id,
          });
        } else if (toStatus === 'VERIFIED') {
          await recordReputation(tx, {
            userId: report.authorId, kind: 'CORROBORATED_REPORT',
            subjectType: 'intel_report', subjectId: report.id, weight: 2,
          });
          if (userId !== report.authorId) {
            await recordReputation(tx, {
              userId, kind: 'VERIFIED_CONTRIBUTION',
              subjectType: 'intel_report', subjectId: report.id,
            });
          }
        }
      }
      return decision;
    });
  }
}
