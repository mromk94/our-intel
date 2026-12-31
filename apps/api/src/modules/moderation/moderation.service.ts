import { Injectable, NotFoundException } from '@nestjs/common';
import type { ContentReportReason, ModerationActionKind, ModerationCaseStatus, TargetType } from '@prisma/client';
import { recordReputation } from '../../common/reputation';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { VerificationService } from '../verification/verification.service';

/** Reasons that jump the moderation queue and open a verification review. */
const ESCALATED_REASONS: Partial<Record<ContentReportReason, number>> = {
  PRIVACY: 20,
  VIOLENCE: 15,
};

@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verification: VerificationService,
  ) {}

  /**
   * User-filed report → ContentReport row + a ModerationCase so reviewers
   * have a single queue. Duplicate open cases for the same target are reused.
   * Privacy/violence reports on intel also open a verification review —
   * a privacy leak is a verification problem too.
   */
  async fileReport(reporterId: string, dto: { targetType: TargetType; targetId: string; reason: ContentReportReason; detail?: string }) {
    const priority = ESCALATED_REASONS[dto.reason] ?? 0;
    const report = await this.prisma.$transaction(async (tx) => {
      const row = await tx.contentReport.create({
        data: { reporterId, targetType: dto.targetType, targetId: dto.targetId, reason: dto.reason, detail: dto.detail },
      });
      const openCase = await tx.moderationCase.findFirst({
        where: { targetType: dto.targetType, targetId: dto.targetId, status: { in: ['OPEN', 'TRIAGED'] } },
      });
      if (!openCase) {
        await tx.moderationCase.create({
          data: { targetType: dto.targetType, targetId: dto.targetId, reporterId, reason: dto.reason, priority },
        });
      } else if (priority > openCase.priority) {
        await tx.moderationCase.update({ where: { id: openCase.id }, data: { priority } });
      }
      return row;
    });
    if (priority > 0 && dto.targetType === 'REPORT') {
      await this.verification.escalate(
        dto.targetId,
        dto.reason === 'PRIVACY' ? 'PRIVACY_VIOLATION' : 'VIOLENCE',
        `${dto.reason.toLowerCase()} report filed — review queued`,
      );
    }
    return report;
  }

  async cases(q: CursorQueryDto & { status?: string }) {
    const page = await paginateById(this.prisma.moderationCase, q, {
      where: q.status ? { status: q.status as ModerationCaseStatus } : {},
      include: { actions: { orderBy: { createdAt: 'desc' } }, reporter: { select: { handle: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** Moderation action — action row, case status, audit log, atomically. */
  async takeAction(moderatorId: string, caseId: string, dto: { kind: ModerationActionKind; reason?: string; priority?: number }) {
    const modCase = await this.prisma.moderationCase.findUnique({ where: { id: caseId } });
    if (!modCase) throw new NotFoundException('Case not found');
    return this.prisma.$transaction(async (tx) => {
      const action = await tx.moderationAction.create({
        data: { caseId, moderatorId, kind: dto.kind, reason: dto.reason },
      });
      const status: ModerationCaseStatus =
        dto.kind === 'NOTE' ? 'TRIAGED' : 'RESOLVED';
      await tx.moderationCase.update({ where: { id: caseId }, data: { status, resolvedAt: status === 'RESOLVED' ? new Date() : null } });
      await tx.auditLog.create({
        data: {
          actorId: moderatorId,
          action: `moderation.${dto.kind.toLowerCase()}`,
          targetType: modCase.targetType,
          targetId: modCase.targetId,
          metadata: { caseId, reason: dto.reason ?? null },
        },
      });
      // Moderation history lands on the sanctioned user's reputation ledger.
      if (modCase.targetType === 'USER' && modCase.targetId) {
        await recordReputation(tx, {
          userId: modCase.targetId, kind: 'MODERATION_ACTION',
          subjectType: 'moderation_case', subjectId: caseId,
          weight: -1, note: `${dto.kind}: ${dto.reason ?? ''}`.slice(0, 300),
        });
      }
      return action;
    });
  }
}
