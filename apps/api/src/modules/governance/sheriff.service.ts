import {
  BadRequestException, ConflictException, ForbiddenException,
  Injectable, NotFoundException,
} from '@nestjs/common';
import type {
  ModerationActionKind, ModerationCase, Prisma, RestrictionKind,
  SheriffCommission, UserRole,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationDispatchService } from '../notifications/dispatch.service';
import { GovernanceService, type SheriffTarget } from './governance.service';
import { JurisdictionService, type JurisdictionSnapshot } from './jurisdiction.service';
import {
  SHERIFF_ACTION_KINDS, SHERIFF_OVERSIGHT, SHERIFF_REQUIRED_POLICIES,
  type SheriffActionKind,
} from './governance.policy';

export interface SheriffActor {
  id: string;
  role: UserRole;
}

/**
 * Phase 2 — sheriff operations. A commission is power exercised through
 * the existing moderation pipeline: `act()` runs the full
 * assertSheriffTargetable pipeline, then delegates enforcement to
 * ModerationService.takeAction (charter-stamped) inside ONE transaction
 * that also writes the SheriffAction oversight link + jurisdiction proof.
 *
 * Reversal is oversight-tier (ELECTORAL ∪ MODERATION): it marks the link,
 * reopens the case, issues the reviewer's compensating action through the
 * same pipeline, and notifies the commission holder — accountability is
 * symmetric.
 */
@Injectable()
export class SheriffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly governance: GovernanceService,
    private readonly jurisdiction: JurisdictionService,
    private readonly moderation: ModerationService,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  // ------------------------------------------------------------ queue

  /**
   * The sheriff's scoped queue — open cases routed to one of the caller's
   * active commissions. Each row carries the covering commission, the
   * jurisdiction snapshot (audit-grade), and where the case sits in the
   * overlap order (primary = smallest covering commission overall).
   */
  async queue(userId: string, opts: { take?: number } = {}) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const take = Math.min(opts.take ?? 25, 50);

    const cases = await this.prisma.moderationCase.findMany({
      where: { status: { in: ['OPEN', 'TRIAGED'] } },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      take: take * 3, // over-fetch — unrouted cases are filtered out
      include: { reporter: { select: { handle: true } } },
    });

    const mineIds = new Set(mine.map((c) => c.id));
    const items: Array<{
      case: ModerationCase & { reporter: { handle: string } | null };
      commission: SheriffCommission;
      snapshot: JurisdictionSnapshot;
      primaryCommissionId: string | null;
      conflict: boolean;
    }> = [];

    for (const kase of cases) {
      if (items.length >= take) break;
      const route = await this.jurisdiction.routeCase(kase.id);
      if (route.unrouted) continue;
      const covering = [route.primary, ...route.escalations]
        .filter((c): c is SheriffCommission => c !== null)
        .find((c) => mineIds.has(c.id));
      if (!covering) continue;
      items.push({
        case: kase,
        commission: covering,
        snapshot: route.snapshot,
        primaryCommissionId: route.primary?.id ?? null,
        conflict: kase.reporterId === userId, // visible but not actionable
      });
    }
    return { items, commissions: mine.map((c) => ({ id: c.id, level: c.level })) };
  }

  // ------------------------------------------------------------- act

  /**
   * Exercise the commission on a case. Order of authority:
   *   route → smallest covering OWN commission → action-kind whitelist →
   *   assertSheriffTargetable (liveness, charter policies, no-self, USER-only,
   *   no diplomats, no sheriffs, jurisdiction, COI) → takeAction + link, atomically.
   */
  async act(userId: string, caseId: string, dto: {
    kind: SheriffActionKind;
    reason?: string;
    priority?: number;
    restrictionKind?: RestrictionKind;
    expiresAt?: string;
  }) {
    if (!(SHERIFF_ACTION_KINDS as readonly string[]).includes(dto.kind)) {
      throw new ForbiddenException(
        `Sheriff commissions do not confer ${dto.kind} — staff-tier authority only`,
      );
    }
    const kase = await this.prisma.moderationCase.findUnique({ where: { id: caseId } });
    if (!kase) throw new NotFoundException('Case not found');
    if (kase.status === 'RESOLVED' || kase.status === 'DISMISSED') {
      throw new ConflictException('Case is already closed');
    }

    const route = await this.jurisdiction.routeCase(caseId);
    if (!route.snapshot.node) {
      throw new ForbiddenException('Case has no resolvable jurisdiction — routed to staff queue');
    }
    const covering = [route.primary, ...route.escalations]
      .filter((c): c is SheriffCommission => c !== null)
      .find((c) => c.userId === userId);
    if (!covering) {
      throw new ForbiddenException('No active commission covers this case’s jurisdiction');
    }
    // Caretaker rule (Article XV) — temporary officers never issue
    // permanent administrative sanctions; account restrictions are
    // reserved for elected commissions.
    if (covering.isCaretaker && dto.kind === 'ACCOUNT_RESTRICTION') {
      throw new ForbiddenException('Caretaker commissions cannot issue account restrictions — elected sheriffs only');
    }

    // The invariant matrix applies to the sanctioned user — for content
    // targets that's the author; incidents carry no user to judge.
    const target = await this.caseTarget(kase);
    if (target) {
      await this.governance.assertSheriffTargetable(covering, target, { caseId });
    } else {
      // INCIDENT: no targetable user — commission liveness, charter gate,
      // COI and jurisdiction still apply.
      this.governance.assertCommissionActive(covering);
      await this.governance.requireActivePolicies([...SHERIFF_REQUIRED_POLICIES]);
      await this.governance.assertNoConflict(covering, caseId);
      if (!(await this.governance.nodeCovers(covering, route.snapshot.node))) {
        throw new ForbiddenException('Case is outside this commission’s jurisdiction');
      }
    }

    const { action, link } = await this.prisma.$transaction(async (tx) => {
      const action = await this.moderation.takeAction(userId, caseId, {
        kind: dto.kind as ModerationActionKind,
        reason: dto.reason,
        priority: dto.priority,
        restrictionKind: dto.restrictionKind,
        expiresAt: dto.expiresAt,
        policyKeys: [...SHERIFF_REQUIRED_POLICIES],
      }, tx);
      const link = await tx.sheriffAction.create({
        data: {
          commissionId: covering.id,
          actionId: action.id,
          caseId,
          jurisdiction: route.snapshot as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'governance.sheriff_action',
          targetType: 'ELECTION',
          targetId: covering.id,
          metadata: {
            caseId, actionId: action.id, kind: dto.kind,
            node: route.snapshot.node as unknown as Prisma.InputJsonValue,
            resolvedVia: route.snapshot.resolvedVia,
          },
        },
      });
      return { action, link };
    });
    return { action, sheriffAction: link, commissionId: covering.id };
  }

  // --------------------------------------------------------- reversal

  /**
   * Oversight reversal — ELECTORAL ∪ MODERATION only. Marks the link
   * reversed, reopens the case for reconsideration, issues the reviewer's
   * compensating action (REINSTATEMENT for user sanctions; NOTE otherwise —
   * content restoration is a staff follow-up), audits + notifies the
   * commission holder.
   */
  async reverse(actor: SheriffActor, sheriffActionId: string, reason: string) {
    if (!SHERIFF_OVERSIGHT.includes(actor.role)) {
      throw new ForbiddenException('Sheriff-action reversal requires electoral or moderation authority');
    }
    if (!reason?.trim()) throw new BadRequestException('A reversal reason is required');

    const link = await this.prisma.sheriffAction.findUnique({
      where: { id: sheriffActionId },
      include: { action: true, commission: { select: { userId: true } } },
    });
    if (!link) throw new NotFoundException('Sheriff action not found');
    if (link.reversedAt) throw new ConflictException('Sheriff action already reversed');

    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.sheriffAction.update({
        where: { id: sheriffActionId },
        data: { reversedById: actor.id, reversedAt: new Date() },
      });
      // Reopen — the case goes back on the board for reconsideration.
      await tx.moderationCase.update({
        where: { id: link.caseId },
        data: { status: 'OPEN', resolvedAt: null },
      });
      const compensating = await this.moderation.takeAction(actor.id, link.caseId, {
        kind: link.action.kind !== 'REINSTATEMENT' && (await this.isUserCase(tx, link.caseId))
          ? 'REINSTATEMENT'
          : 'NOTE',
        reason: `Reversal of sheriff action ${link.actionId}: ${reason}`,
      }, tx);
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'governance.sheriff_action_reversed',
          targetType: 'ELECTION',
          targetId: link.commissionId,
          metadata: {
            sheriffActionId, originalActionId: link.actionId,
            compensatingActionId: compensating.id, reason,
          },
        },
      });
      return { compensating };
    });

    await this.dispatch.notify({
      userId: link.commission.userId,
      kind: 'GOVERNANCE',
      title: 'A sheriff action was reversed',
      body: `Oversight reversed your ${link.action.kind.toLowerCase().replace(/_/g, ' ')} action: ${reason}`,
    });
    return { reversed: true, compensatingAction: outcome.compensating };
  }

  // ---------------------------------------------------- history + stats

  /** The caller's own sheriff action ledger. */
  async myActions(userId: string, opts: { take?: number; cursor?: string } = {}) {
    const commissions = await this.prisma.sheriffCommission.findMany({
      where: { userId }, select: { id: true },
    });
    if (!commissions.length) return { items: [] };
    const take = Math.min(opts.take ?? 25, 50);
    return this.prisma.sheriffAction.findMany({
      where: { commissionId: { in: commissions.map((c) => c.id) } },
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        action: { select: { kind: true, reason: true, createdAt: true } },
      },
    });
  }

  /** Oversight ledger — every sheriff action, filterable. */
  async oversight(opts: {
    commissionId?: string; reversed?: boolean; take?: number;
  } = {}) {
    return this.prisma.sheriffAction.findMany({
      where: {
        ...(opts.commissionId ? { commissionId: opts.commissionId } : {}),
        ...(opts.reversed === undefined ? {} : opts.reversed ? { reversedAt: { not: null } } : { reversedAt: null }),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(opts.take ?? 50, 100),
      include: {
        action: { select: { kind: true, reason: true, createdAt: true, moderatorId: true } },
        commission: {
          select: {
            id: true, level: true, countryId: true, adminAreaId: true, localityId: true,
            user: { select: { handle: true } },
          },
        },
      },
    });
  }

  /**
   * A user's public sheriff record — every commission they hold or held,
   * with the geo names resolved for display. Public read (transparency):
   * a member's claim to office is inspectable from their profile.
   */
  async record(userId: string) {
    const commissions = await this.prisma.sheriffCommission.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        country: { select: { name: true, iso2: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
        election: { select: { id: true, name: true } },
      },
    });
    return {
      commissions: commissions.map((c) => ({
        id: c.id, level: c.level, status: c.status,
        isCaretaker: c.isCaretaker,
        commissionRef: c.commissionRef, certificationRef: c.certificationRef,
        termStartAt: c.termStartAt, termEndsAt: c.termEndsAt,
        country: c.country?.name ?? null, countryIso: c.country?.iso2 ?? null,
        adminArea: c.adminArea?.name ?? null, locality: c.locality?.name ?? null,
        electionId: c.election?.id ?? null, electionName: c.election?.name ?? null,
      })),
    };
  }

  /**
   * Accountability stats — actions by kind, reversal rate, per-commission.
   * Public read (transparency): sheriffs' exercise of power is inspectable.
   */
  async accountability(commissionId: string) {
    const commission = await this.prisma.sheriffCommission.findUnique({
      where: { id: commissionId },
      select: {
        id: true, status: true, level: true, termStartAt: true, termEndsAt: true,
        user: { select: { handle: true } },
      },
    });
    if (!commission) throw new NotFoundException('Commission not found');
    const actions = await this.prisma.sheriffAction.findMany({
      where: { commissionId },
      select: { reversedAt: true, action: { select: { kind: true } } },
    });
    const byKind: Record<string, number> = {};
    for (const a of actions) byKind[a.action.kind] = (byKind[a.action.kind] ?? 0) + 1;
    const reversed = actions.filter((a) => a.reversedAt).length;
    return {
      commission,
      totalActions: actions.length,
      reversedActions: reversed,
      reversalRate: actions.length ? reversed / actions.length : 0,
      byKind,
    };
  }

  // ---------------------------------------------------------- internals

  /** The account a case's sanctions land on — content targets judge their author. */
  private async caseTarget(kase: ModerationCase): Promise<SheriffTarget | null> {
    const authorId = await this.targetAuthorId(kase.targetType, kase.targetId);
    if (!authorId) return null;
    const [user, profile] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: authorId }, select: { role: true } }),
      this.prisma.userProfile.findUnique({
        where: { userId: authorId }, select: { residencyLevel: true },
      }),
    ]);
    const chain = await this.jurisdiction.resolveUser(authorId);
    return {
      userId: authorId,
      role: user?.role ?? 'USER',
      residencyLevel: profile?.residencyLevel ?? null,
      jurisdiction: chain?.countryId
        ? { countryId: chain.countryId, adminAreaId: chain.adminAreaId, localityId: chain.localityId }
        : null,
    };
  }

  private async targetAuthorId(targetType: ModerationCase['targetType'], targetId: string): Promise<string | null> {
    switch (targetType) {
      case 'USER': return targetId;
      case 'REPORT': {
        const r = await this.prisma.intelReport.findUnique({
          where: { id: targetId }, select: { authorId: true },
        });
        return r?.authorId ?? null;
      }
      case 'COMMENT': {
        const c = await this.prisma.comment.findUnique({
          where: { id: targetId }, select: { authorId: true },
        });
        return c?.authorId ?? null;
      }
      default: return null; // INCIDENT + others — no sanctioned user
    }
  }

  private async isUserCase(tx: Prisma.TransactionClient, caseId: string): Promise<boolean> {
    const kase = await tx.moderationCase.findUnique({
      where: { id: caseId }, select: { targetType: true },
    });
    return kase?.targetType === 'USER';
  }
}
