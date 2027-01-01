import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { ContentReportReason, ModerationActionKind, ModerationCase, ModerationCaseSource, ModerationCaseStatus, Prisma, RestrictionKind, TargetType } from '@prisma/client';
import { recordReputation } from '../../common/reputation';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { VerificationService } from '../verification/verification.service';

/** Reasons that jump the moderation queue and open a verification review. */
export const ESCALATED_REASONS: Partial<Record<ContentReportReason, number>> = {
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
      await this.openCase(reporterId, dto, 'REPORT', tx);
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

  /**
   * The single case-intake primitive — every moderation case enters here:
   * community reports (REPORT), staff referrals (REFERRAL), sheriff
   * ex-officio openings (OBSERVATION/DISPUTE), and detection jobs
   * (AUTOMATION). Dedupes on (targetType, targetId) among OPEN/TRIAGED
   * cases — a second intake attaches to the live file and bumps priority
   * instead of forking a parallel case. Composable via txClient.
   */
  async openCase(
    reporterId: string | null,
    dto: { targetType: TargetType; targetId: string; reason: ContentReportReason },
    source: ModerationCaseSource = 'REPORT',
    txClient?: Prisma.TransactionClient,
  ): Promise<{ kase: ModerationCase; deduplicated: boolean }> {
    const tx = txClient ?? this.prisma;
    const priority = ESCALATED_REASONS[dto.reason] ?? 0;
    const existing = await tx.moderationCase.findFirst({
      where: { targetType: dto.targetType, targetId: dto.targetId, status: { in: ['OPEN', 'TRIAGED'] } },
    });
    if (existing) {
      const kase = priority > existing.priority
        ? await tx.moderationCase.update({ where: { id: existing.id }, data: { priority } })
        : existing;
      return { kase, deduplicated: true };
    }
    const kase = await tx.moderationCase.create({
      data: {
        targetType: dto.targetType, targetId: dto.targetId,
        reporterId, reason: dto.reason, source, priority,
      },
    });
    return { kase, deduplicated: false };
  }

  async cases(q: CursorQueryDto & { status?: string }) {
    const page = await paginateById(this.prisma.moderationCase, q, {
      where: q.status ? { status: q.status as ModerationCaseStatus } : {},
      include: { actions: { orderBy: { createdAt: 'desc' } }, reporter: { select: { handle: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /**
   * Moderation action — action row, case status, audit log, and the actual
   * enforcement effect, atomically:
   *   CONTENT_REMOVAL        → report lifecycle REMOVED (comment: hidden)
   *   VISIBILITY_RESTRICTION → report visibility RESTRICTED
   *   ACCOUNT_RESTRICTION    → scoped UserRestriction row
   *   ACCOUNT_SUSPENSION/BAN → user status SUSPENDED
   *   REINSTATEMENT          → lift restrictions + reactivate
   *   ESCALATION             → TRIAGED + priority bump
   */
  async takeAction(moderatorId: string, caseId: string, dto: {
    kind: ModerationActionKind; reason?: string; priority?: number;
    restrictionKind?: RestrictionKind; expiresAt?: string;
    /**
     * Sheriff path — when set, ACCOUNT_RESTRICTION writes a
     * jurisdiction-scoped CommunityRestriction (always expires) against
     * `userId`, instead of a platform-wide UserRestriction. That power
     * never reaches sheriffs.
     */
    communityRestriction?: {
      userId: string;
      commissionId: string;
      level: 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY';
      countryId: string;
      adminAreaId?: string | null;
      localityId?: string | null;
    };
    /** Machine-enforceable charter provisions the action asserts (e.g. sheriff powers). */
    policyKeys?: string[];
  }, txClient?: Prisma.TransactionClient) {
    const modCase = await this.prisma.moderationCase.findUnique({ where: { id: caseId } });
    if (!modCase) throw new NotFoundException('Case not found');
    if (dto.kind === 'ACCOUNT_RESTRICTION' && !dto.restrictionKind) {
      throw new BadRequestException('restrictionKind is required for ACCOUNT_RESTRICTION');
    }
    const run = async (tx: Prisma.TransactionClient) => {
      // Record the charter in force at decision time — governance decisions
      // always cite the constitutional version they were taken under.
      const charter = await tx.charterVersion.findFirst({
        where: { status: 'PUBLISHED' }, orderBy: { version: 'desc' }, select: { id: true },
      });
      const action = await tx.moderationAction.create({
        data: {
          caseId, moderatorId, kind: dto.kind, reason: dto.reason,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
          charterVersionId: charter?.id ?? null,
          policyKeys: dto.policyKeys ?? [],
        },
      });
      const status: ModerationCaseStatus =
        dto.kind === 'NOTE' || dto.kind === 'ESCALATION' ? 'TRIAGED' : 'RESOLVED';
      await tx.moderationCase.update({
        where: { id: caseId },
        data: {
          status,
          resolvedAt: status === 'RESOLVED' ? new Date() : null,
          ...(dto.kind === 'ESCALATION' ? { priority: Math.max(dto.priority ?? 15, modCase.priority + 5) } : {}),
        },
      });

      // --- enforcement effects ---------------------------------------------
      if (dto.kind === 'CONTENT_REMOVAL' && modCase.targetType === 'REPORT') {
        await tx.intelReport.update({
          where: { id: modCase.targetId },
          data: { lifecycle: 'REMOVED' },
        });
      }
      if (dto.kind === 'CONTENT_REMOVAL' && modCase.targetType === 'COMMENT') {
        await tx.comment.updateMany({
          where: { id: modCase.targetId },
          data: { status: 'HIDDEN' },
        });
      }
      if (dto.kind === 'VISIBILITY_RESTRICTION' && modCase.targetType === 'REPORT') {
        await tx.intelReport.update({
          where: { id: modCase.targetId },
          data: { visibility: 'RESTRICTED' },
        });
      }
      if ((dto.kind === 'ACCOUNT_SUSPENSION' || dto.kind === 'ACCOUNT_BAN') && modCase.targetType === 'USER') {
        await tx.user.update({
          where: { id: modCase.targetId },
          data: { status: 'SUSPENDED' },
        });
      }
      if (dto.kind === 'ACCOUNT_RESTRICTION' && dto.communityRestriction) {
        if (!dto.expiresAt) {
          throw new BadRequestException('Community restrictions must carry an expiry');
        }
        const scope = dto.communityRestriction;
        await tx.communityRestriction.create({
          data: {
            userId: scope.userId,
            commissionId: scope.commissionId,
            caseId,
            level: scope.level,
            countryId: scope.countryId,
            adminAreaId: scope.adminAreaId ?? null,
            localityId: scope.localityId ?? null,
            kind: dto.restrictionKind!,
            reason: dto.reason ?? null,
            expiresAt: new Date(dto.expiresAt),
          },
        });
      } else if (dto.kind === 'ACCOUNT_RESTRICTION' && modCase.targetType === 'USER') {
        await tx.userRestriction.create({
          data: {
            userId: modCase.targetId,
            kind: dto.restrictionKind!,
            reason: dto.reason ?? null,
            createdById: moderatorId,
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
          },
        });
      }
      if (dto.kind === 'REINSTATEMENT' && modCase.targetType === 'USER') {
        await tx.userRestriction.updateMany({
          where: { userId: modCase.targetId, liftedAt: null },
          data: { liftedAt: new Date(), liftedById: moderatorId },
        });
        await tx.communityRestriction.updateMany({
          where: { userId: modCase.targetId, revokedAt: null },
          data: { revokedAt: new Date(), revokedById: moderatorId },
        });
        await tx.user.updateMany({
          where: { id: modCase.targetId, status: 'SUSPENDED' },
          data: { status: 'ACTIVE' },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: moderatorId,
          action: `moderation.${dto.kind.toLowerCase()}`,
          targetType: modCase.targetType,
          targetId: modCase.targetId,
          metadata: { caseId, reason: dto.reason ?? null, restrictionKind: dto.restrictionKind ?? null },
        },
      });
      // Moderation history lands on the sanctioned user's reputation ledger.
      if (modCase.targetType === 'USER' && modCase.targetId) {
        await recordReputation(tx, {
          userId: modCase.targetId, kind: 'MODERATION_ACTION',
          subjectType: 'moderation_case', subjectId: caseId,
          weight: dto.kind === 'REINSTATEMENT' ? 1 : -1,
          note: `${dto.kind}: ${dto.reason ?? ''}`.slice(0, 300),
        });
      }
      return action;
    };
    return txClient ? run(txClient) : this.prisma.$transaction(run);
  }

  /** User-facing appeal — attaches to the appealed action when given. */
  async fileAppeal(userId: string, dto: { actionId?: string; body: string }) {
    if (dto.actionId) {
      const action = await this.prisma.moderationAction.findUnique({ where: { id: dto.actionId } });
      if (!action) throw new NotFoundException('Moderation action not found');
    }
    return this.prisma.appeal.create({
      data: { userId, actionId: dto.actionId ?? null, body: dto.body },
    });
  }
}
