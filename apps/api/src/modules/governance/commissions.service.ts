import {
  BadRequestException, ConflictException, ForbiddenException,
  Injectable, NotFoundException,
} from '@nestjs/common';
import type { JurisdictionLevel, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PLATFORM } from '../../common/auth/staff-roles';
import { NotificationDispatchService } from '../notifications/dispatch.service';
import { ElectionsService } from './elections.service';

const DAY_MS = 86400e3;
const DEFAULT_CARETAKER_TERM_DAYS = 30;

export interface CommissionActor {
  id: string;
  role: UserRole;
}

/**
 * Commission tenure management (PROMPT 06). ElectionsService owns the
 * electoral-side lifecycle (mint on certify, appoint, suspend, revoke);
 * this service owns the holder-side lifecycle (resign) and the exceptional
 * caretaker track — a global-admin power the electoral tier never holds.
 *
 * Caretaker rules (Article XV): PLATFORM-tier only, justification
 * required, term capped to governance.caretakerTermDays, publicly
 * distinguished via isCaretaker, always audited, and mandatory election
 * follow-up — either linked when an election is scheduled on the node or
 * forced by succession at certify time. A caretaker cannot be renewed or
 * silently re-appointed under a new label.
 */
@Injectable()
export class CommissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly elections: ElectionsService,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  /**
   * Holder-initiated resignation — ends the commission and starts the
   * succession workflow: electoral administration is notified so a
   * successor election gets scheduled.
   */
  async resign(userId: string, commissionId: string, reason?: string) {
    const commission = await this.prisma.sheriffCommission.findUnique({
      where: { id: commissionId },
    });
    if (!commission || commission.userId !== userId) {
      throw new NotFoundException('Commission not found');
    }
    if (!['ACTIVE', 'SUSPENDED'].includes(commission.status)) {
      throw new ConflictException(`A ${commission.status.toLowerCase()} commission cannot be resigned`);
    }
    const updated = await this.prisma.sheriffCommission.update({
      where: { id: commissionId },
      data: { status: 'RESIGNED', resignedAt: new Date(), resignReason: reason ?? null },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: userId,
        action: 'governance.commission_resigned',
        targetType: 'ELECTION',
        targetId: commissionId,
        metadata: {
          level: commission.level, caretaker: commission.isCaretaker,
          reason: reason ?? null,
        },
      },
    });
    // Succession — electoral administration is told a seat is vacant.
    await this.notifyElectoral(
      'Sheriff seat vacant — successor needed',
      `The sheriff for this ${commission.level.toLowerCase().replace('_', ' ')} node resigned${reason ? `: ${reason}` : '.'} A successor election should be scheduled.`,
      `gov:resigned:${commissionId}`,
    );
    return { commission: updated, succession: 'electoral_notified' };
  }

  /**
   * Exceptional caretaker appointment — Article XV. PLATFORM-tier
   * (Global Admin) only; a documented justification and a hard-capped
   * short term are mandatory. Caretakers are publicly flagged and carry
   * a mandatory election follow-up obligation.
   */
  async appointCaretaker(actor: CommissionActor, input: {
    userId: string;
    level: JurisdictionLevel;
    countryId: string;
    adminAreaId?: string;
    localityId?: string;
    justification: string;
    termDays?: number;
  }) {
    if (!PLATFORM.includes(actor.role) && actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Caretaker appointments require Global Admin approval');
    }
    if (!input.justification?.trim() || input.justification.trim().length < 10) {
      throw new BadRequestException('A documented justification is required for caretaker appointments');
    }
    const node = await this.elections.validateNode(input);
    const target = await this.prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, status: true, role: true },
    });
    if (!target || target.status !== 'ACTIVE') throw new NotFoundException('User not found or not active');
    if (target.role !== 'USER') {
      throw new BadRequestException('Commissions can only be granted to ordinary users — sheriffs keep USER role');
    }
    const existing = await this.prisma.sheriffCommission.findFirst({
      where: { userId: input.userId, status: 'ACTIVE', termEndsAt: { gt: new Date() } },
      select: { id: true },
    });
    if (existing) throw new ConflictException('User already holds an active commission');

    const capDays = await this.configInt('governance.caretakerTermDays', DEFAULT_CARETAKER_TERM_DAYS);
    const termDays = Math.min(input.termDays ?? capDays, capDays); // caller may shorten, never lengthen
    const now = new Date();
    const termEnds = new Date(now.getTime() + termDays * DAY_MS);

    const commission = await this.prisma.sheriffCommission.create({
      data: {
        userId: input.userId, electionId: null,
        ...node,
        status: 'ACTIVE', termStartAt: now, termEndsAt: termEnds,
        appointedById: actor.id,
        isCaretaker: true,
        caretakerJustification: input.justification.trim(),
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'governance.caretaker_appointed',
        targetType: 'ELECTION',
        targetId: commission.id,
        metadata: {
          userId: input.userId, level: node.level, termDays,
          justification: input.justification.trim(),
        },
      },
    });
    await this.dispatch.notify({
      userId: input.userId, kind: 'GOVERNANCE',
      title: 'Caretaker sheriff appointment',
      body: `You have been appointed caretaker sheriff until ${termEnds.toDateString()}. A successor election is required.`,
      dedupeKey: `gov:caretaker:${commission.id}`,
    });
    return { commission, requiresFollowUpElection: true, termDays };
  }

  /** Notify every ACTIVE electoral-tier admin — the succession signal. */
  private async notifyElectoral(title: string, body: string, dedupeKey: string) {
    const admins = await this.prisma.user.findMany({
      where: { role: { in: ['ELECTORAL_ADMIN', 'PLATFORM_ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' },
      select: { id: true },
      take: 20,
    });
    for (const a of admins) {
      await this.dispatch.notify({
        userId: a.id, kind: 'GOVERNANCE', title, body,
        dedupeKey: `${dedupeKey}:${a.id}`,
      });
    }
  }

  private async configInt(key: string, fallback: number): Promise<number> {
    const row = await this.prisma.platformConfig.findUnique({ where: { key } });
    const v = typeof row?.value === 'number' ? row.value : Number(row?.value);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  }
}
