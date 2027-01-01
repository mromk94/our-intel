import {
  BadRequestException, ConflictException, ForbiddenException, HttpException,
  HttpStatus, Injectable, NotFoundException,
} from '@nestjs/common';
import type {
  ContentReportReason, ModerationActionKind, ModerationCase, ModerationCaseSource,
  ModerationCaseStatus, Prisma, RestrictionKind, SheriffCommission, TargetType, UserRole,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { GovernanceService, type SheriffTarget } from './governance.service';
import { JurisdictionService, type JurisdictionChain, type JurisdictionSnapshot } from './jurisdiction.service';
import {
  SHERIFF_ACTION_KINDS, SHERIFF_MAX_RESTRICTION_DAYS, SHERIFF_OVERSIGHT,
  SHERIFF_RATE_LIMIT, SHERIFF_REQUIRED_POLICIES,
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
  ) {}

  // ------------------------------------------------------------ queue

  /**
   * The sheriff's scoped queue — open cases routed to one of the caller's
   * active commissions. Each row carries the covering commission, the
   * jurisdiction snapshot (audit-grade), and where the case sits in the
   * overlap order (primary = smallest covering commission overall).
   */
  async queue(userId: string, opts: {
    take?: number;
    reason?: ContentReportReason;
    status?: ModerationCaseStatus;
    targetType?: TargetType;
    source?: ModerationCaseSource;
  } = {}) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const take = Math.min(opts.take ?? 25, 50);

    const cases = await this.prisma.moderationCase.findMany({
      where: {
        status: opts.status ? opts.status : { in: ['OPEN', 'TRIAGED'] },
        ...(opts.reason ? { reason: opts.reason } : {}),
        ...(opts.targetType ? { targetType: opts.targetType } : {}),
        ...(opts.source ? { source: opts.source } : {}),
      },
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
        // COI only for community reports the sheriff filed personally —
        // their own ex-officio observations/disputes are actionable.
        conflict: kase.reporterId === userId && (!kase.source || kase.source === 'REPORT'),
      });
    }
    return { items, commissions: mine.map((c) => ({ id: c.id, level: c.level })) };
  }

  // ------------------------------------------------------ dashboard

  /**
   * Command overview — the real numbers behind the dashboard tiles.
   * One bounded scan routes recent cases once and buckets covered ones
   * by status; escalations + open appeals are measured against the
   * covered set, not guessed. Dev-scale honest — a dedicated geo index
   * is the follow-up when case volume outgrows the scan cap.
   */
  async overview(userId: string) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const mineIds = new Set(mine.map((c) => c.id));

    const scanned = await this.prisma.moderationCase.findMany({
      where: { status: { in: ['OPEN', 'TRIAGED', 'RESOLVED', 'DISMISSED'] } },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      take: 400,
      select: { id: true, status: true },
    });
    const coveredIds: string[] = [];
    const buckets = { pending: 0, active: 0, resolved: 0 };
    for (const kase of scanned) {
      const route = await this.jurisdiction.routeCase(kase.id);
      if (route.unrouted) continue;
      const covered = [route.primary, ...route.escalations]
        .some((c) => c && mineIds.has(c.id));
      if (!covered) continue;
      coveredIds.push(kase.id);
      if (kase.status === 'OPEN') buckets.pending++;
      else if (kase.status === 'TRIAGED') buckets.active++;
      else buckets.resolved++;
    }

    const [escalatedCases, outstandingAppeals, announcements] = coveredIds.length
      ? await Promise.all([
          this.prisma.moderationCase.count({
            where: { id: { in: coveredIds }, actions: { some: { kind: 'ESCALATION' } } },
          }),
          this.prisma.appeal.count({
            where: { status: 'OPEN', action: { caseId: { in: coveredIds } } },
          }),
          this.prisma.communityAnnouncement.count({ where: { authorId: userId } }),
        ])
      : [0, 0, await this.prisma.communityAnnouncement.count({ where: { authorId: userId } })];

    return {
      commissions: mine.map((c) => ({
        id: c.id, level: c.level, status: c.status,
        countryId: c.countryId, adminAreaId: c.adminAreaId, localityId: c.localityId,
        isCaretaker: c.isCaretaker, commissionRef: c.commissionRef,
        certificationRef: c.certificationRef,
        termStartAt: c.termStartAt, termEndsAt: c.termEndsAt, electionId: c.electionId,
      })),
      cases: {
        ...buckets,
        escalated: escalatedCases,
        scanned: scanned.length, // honesty — counts are exact within the scan bound
      },
      outstandingAppeals,
      announcements,
    };
  }

  /**
   * Case detail — everything a covering sheriff needs to judge, with the
   * same scoping rule as the queue: the case must resolve into one of the
   * caller's commissions. Appeal bodies stay confidential (appellant →
   * reviewer channel); status + decision surfaces instead.
   */
  async caseDetail(userId: string, caseId: string) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const kase = await this.prisma.moderationCase.findUnique({
      where: { id: caseId },
      include: {
        reporter: { select: { handle: true } },
        actions: {
          orderBy: { createdAt: 'asc' },
          include: {
            moderator: { select: { handle: true, role: true } },
            sheriffAction: { select: { commissionId: true, reversedAt: true } },
          },
        },
      },
    });
    if (!kase) throw new NotFoundException('Case not found');
    const route = await this.jurisdiction.routeCase(caseId);
    if (route.unrouted || !route.snapshot.node) {
      throw new ForbiddenException('Case has no resolvable jurisdiction');
    }
    const mineIds = new Set(mine.map((c) => c.id));
    const covering = [route.primary, ...route.escalations]
      .filter((c): c is SheriffCommission => c !== null)
      .find((c) => mineIds.has(c.id));
    if (!covering) {
      throw new ForbiddenException('No active commission covers this case’s jurisdiction');
    }

    const actionIds = kase.actions.map((a) => a.id);
    const [appeals, restrictions] = await Promise.all([
      actionIds.length
        ? this.prisma.appeal.findMany({
            where: { actionId: { in: actionIds } },
            select: { id: true, appealRef: true, actionId: true, status: true, decisionNote: true, decidedAt: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      // Community restrictions imposed under this case — the Level-4 record.
      this.prisma.communityRestriction.findMany({
        where: { caseId },
        select: {
          id: true, kind: true, level: true, countryId: true, adminAreaId: true,
          localityId: true, startsAt: true, expiresAt: true, revokedAt: true, reason: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      case: {
        id: kase.id, targetType: kase.targetType, targetId: kase.targetId,
        reason: kase.reason, status: kase.status, priority: kase.priority,
        createdAt: kase.createdAt, resolvedAt: kase.resolvedAt,
        reporter: kase.reporter,
      },
      jurisdiction: route.snapshot,
      commission: { id: covering.id, level: covering.level, isCaretaker: covering.isCaretaker },
      conflict: kase.reporterId === userId && (!kase.source || kase.source === 'REPORT'),
      target: await this.targetPreview(kase.targetType, kase.targetId),
      // Applicable policy is stamped on every action — the charter audit trail.
      actions: kase.actions.map((a) => ({
        id: a.id, kind: a.kind, reason: a.reason, expiresAt: a.expiresAt,
        policyKeys: a.policyKeys, createdAt: a.createdAt,
        moderator: a.sheriffAction ? a.moderator : null, // staff actors stay anonymous to sheriffs
        sheriffCommissionId: a.sheriffAction?.commissionId ?? null,
        reversedAt: a.sheriffAction?.reversedAt ?? null,
      })),
      appeals: appeals.map((a) => ({
        id: a.id, appealRef: a.appealRef, actionId: a.actionId, status: a.status,
        decisionNote: a.decisionNote, decidedAt: a.decidedAt, createdAt: a.createdAt,
      })),
      restrictions: restrictions.map((r) => ({
        ...r,
        active: !r.revokedAt && r.startsAt <= new Date() && r.expiresAt > new Date(),
      })),
    };
  }

  /** Confidential-respecting content preview for a case target. */
  private async targetPreview(targetType: TargetType, targetId: string) {
    switch (targetType) {
      case 'REPORT': {
        const r = await this.prisma.intelReport.findUnique({
          where: { id: targetId },
          select: {
            publicRef: true, title: true, description: true, createdAt: true,
            author: { select: { handle: true } },
          },
        });
        return r ? {
          kind: 'REPORT', publicRef: r.publicRef, title: r.title,
          excerpt: r.description.slice(0, 400), createdAt: r.createdAt,
          authorHandle: r.author?.handle ?? null,
        } : { kind: 'REPORT', missing: true };
      }
      case 'COMMENT': {
        const c = await this.prisma.comment.findUnique({
          where: { id: targetId },
          select: { body: true, status: true, createdAt: true, author: { select: { handle: true } } },
        });
        return c ? {
          kind: 'COMMENT', excerpt: c.body.slice(0, 400), status: c.status,
          createdAt: c.createdAt, authorHandle: c.author?.handle ?? null,
        } : { kind: 'COMMENT', missing: true };
      }
      case 'USER': {
        const u = await this.prisma.user.findUnique({
          where: { id: targetId },
          select: { handle: true, role: true, status: true, createdAt: true },
        });
        return u ? {
          kind: 'USER', handle: u.handle, role: u.role, status: u.status, createdAt: u.createdAt,
        } : { kind: 'USER', missing: true };
      }
      default:
        return { kind: targetType, id: targetId };
    }
  }

  /**
   * Appeals outstanding in the caller's jurisdiction — appeal bodies are
   * confidential to the reviewer channel; sheriffs see which of their
   * cases/actions are under appeal and the outcome once decided.
   */
  async appeals(userId: string) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const mineIds = new Set(mine.map((c) => c.id));

    const rows = await this.prisma.appeal.findMany({
      where: { actionId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        action: { select: { caseId: true, kind: true } },
      },
    });
    const items: Array<{
      id: string; appealRef: string; status: string; createdAt: Date; decidedAt: Date | null;
      decisionNote: string | null; caseId: string; actionKind: string;
      commission: { id: string; level: string };
    }> = [];
    for (const row of rows) {
      if (!row.action) continue;
      const route = await this.jurisdiction.routeCase(row.action.caseId);
      if (route.unrouted) continue;
      const covering = [route.primary, ...route.escalations]
        .filter((c): c is SheriffCommission => c !== null)
        .find((c) => mineIds.has(c.id));
      if (!covering) continue;
      items.push({
        id: row.id, appealRef: row.appealRef, status: row.status, createdAt: row.createdAt,
        decidedAt: row.decidedAt, decisionNote: row.decisionNote,
        caseId: row.action.caseId, actionKind: row.action.kind,
        commission: { id: covering.id, level: covering.level },
      });
    }
    return { items };
  }

  /**
   * Community announcement — an authorized notice published under the
   * commission's office, always labelled as coming from a community
   * Sheriff (never staff or corporate admin). Writes to the commission's
   * node only; followers are notified through the normal pipeline.
   */
  async announce(userId: string, input: {
    body: string;
    commissionId?: string;
    expiresInDays?: number;
  }) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const commission = input.commissionId
      ? mine.find((c) => c.id === input.commissionId)
      : mine.length === 1 ? mine[0] : undefined;
    if (!commission) {
      throw new BadRequestException(
        mine.length > 1
          ? 'You hold multiple commissions — commissionId must name the issuing office'
          : 'commissionId must name one of your active commissions',
      );
    }
    const body = input.body.trim();
    if (body.length < 10) {
      throw new BadRequestException('Announcements need at least 10 characters of substance');
    }
    const row = await this.prisma.communityAnnouncement.create({
      data: {
        commissionId: commission.id, authorId: userId,
        level: commission.level, countryId: commission.countryId,
        adminAreaId: commission.adminAreaId, localityId: commission.localityId,
        body,
        expiresAt: input.expiresInDays
          ? new Date(Date.now() + Math.min(Math.max(input.expiresInDays, 1), 30) * 86400e3)
          : null,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: userId, action: 'governance.announcement_posted',
        targetType: 'COMMISSION', targetId: commission.id,
        metadata: { announcementId: row.id, level: commission.level },
      },
    });
    return { announcement: this.publicAnnouncement(row, commission) };
  }

  /** Announcements the caller has issued (any commission, any status). */
  async announcements(userId: string) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const rows = await this.prisma.communityAnnouncement.findMany({
      where: { authorId: userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { commission: { select: { id: true, level: true, commissionRef: true, isCaretaker: true } } },
    });
    return {
      items: rows.map((r) => this.publicAnnouncement(r, r.commission as SheriffCommission)),
    };
  }

  private publicAnnouncement(
    a: { id: string; body: string; createdAt: Date; expiresAt: Date | null; level: string },
    c: { id: string; level: string; commissionRef?: string | null; isCaretaker?: boolean },
  ) {
    return {
      id: a.id, body: a.body, createdAt: a.createdAt, expiresAt: a.expiresAt,
      level: a.level,
      // The label is the law — announcements are sheriff notices, not
      // platform statements. The UI renders this verbatim.
      issuedBy: 'community_sheriff' as const,
      commission: {
        id: c.id, level: c.level,
        commissionRef: c.commissionRef ?? null,
        caretaker: c.isCaretaker ?? false,
      },
    };
  }

  // ------------------------------------------------------- case intake

  /**
   * Sheriff-initiated case opening — the ex-officio intake for sources
   * that never arrive as community reports: the sheriff's own
   * OBSERVATIONs and community DISPUTEs taken on for arbitration.
   * (REFERRAL and AUTOMATION cases are written by staff pipelines and
   * detection jobs through the same ModerationService.openCase primitive —
   * the console mints only these two.)
   *
   * Guards, in order — fresh checks at open time, never queue-time state:
   *   1. caller holds an ACTIVE, in-term commission
   *   2. the target resolves a jurisdiction (missing targets 404)
   *   3. one of the caller's commissions covers that jurisdiction
   * The filing rides the same ContentReport + ModerationCase rails as a
   * community report — dedupe attaches to a live file rather than forking
   * a parallel case, and the stamp is OBSERVATION/DISPUTE so the COI rule
   * (sheriffs can't judge their own REPORTs) doesn't misfire.
   */
  async openCase(userId: string, input: {
    targetType: TargetType;
    targetId: string;
    reason: ContentReportReason;
    source?: 'OBSERVATION' | 'DISPUTE';
    detail?: string;
  }) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const source = input.source ?? 'OBSERVATION';
    if (source !== 'OBSERVATION' && source !== 'DISPUTE') {
      throw new BadRequestException('Sheriffs open cases as OBSERVATION or DISPUTE');
    }

    const snapshot = await this.jurisdiction.snapshot(input.targetType, input.targetId);
    if (!snapshot.chain.countryId || !snapshot.node) {
      throw new NotFoundException('Target not found or outside any resolvable jurisdiction');
    }
    const assignments = await this.jurisdiction.applicableCommissions(
      snapshot.chain as JurisdictionChain & { countryId: string },
    );
    const mineIds = new Set(mine.map((c) => c.id));
    const covering = assignments.map((a) => a.commission).find((c) => mineIds.has(c.id));
    if (!covering) {
      throw new ForbiddenException('No active commission covers this target’s jurisdiction');
    }

    const { kase, deduplicated } = await this.prisma.$transaction(async (tx) => {
      // The sheriff's filing is a ContentReport like any member's — the
      // evidence trail stays uniform regardless of who spoke first.
      await tx.contentReport.create({
        data: {
          reporterId: userId, targetType: input.targetType, targetId: input.targetId,
          reason: input.reason, detail: input.detail,
        },
      });
      return this.moderation.openCase(userId, input, source, tx);
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: userId,
        action: 'governance.case_opened',
        targetType: 'COMMISSION',
        targetId: covering.id,
        metadata: {
          caseId: kase.id, source, deduplicated,
          targetType: input.targetType, targetId: input.targetId,
          node: snapshot.node as unknown as Prisma.InputJsonValue,
          resolvedVia: snapshot.resolvedVia,
        },
      },
    });
    return { case: kase, commission: covering, deduplicated };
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

    // Mass-enforcement brake — every recorded sheriff action counts
    // (reversed included: the ledger is history). Tripping the window
    // refuses the action, audits, and alarms electoral admin.
    const windowStart = new Date(Date.now() - SHERIFF_RATE_LIMIT.windowMinutes * 60e3);
    const recentActions = await this.prisma.sheriffAction.count({
      where: { commissionId: covering.id, createdAt: { gt: windowStart } },
    });
    if (recentActions >= SHERIFF_RATE_LIMIT.maxActions) {
      await this.prisma.auditLog.create({
        data: {
          actorId: userId,
          action: 'governance.rate_limit_exceeded',
          targetType: 'COMMISSION',
          targetId: covering.id,
          metadata: {
            windowMinutes: SHERIFF_RATE_LIMIT.windowMinutes,
            count: recentActions, caseId, kind: dto.kind,
          },
        },
      });
      await this.notifyElectoralAdmins(
        covering.id, 'Sheriff rate limit tripped',
        `Commission ${covering.id.slice(0, 8)} recorded ${recentActions} actions in ${SHERIFF_RATE_LIMIT.windowMinutes}m — mass-enforcement brake engaged until the window drains.`,
        `rate_limit:${covering.id}`,
      );
      throw new HttpException(
        `Commission rate limit — ${recentActions} actions in ${SHERIFF_RATE_LIMIT.windowMinutes}m. Electoral administration has been notified.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // The invariant matrix applies to the sanctioned user — for content
    // targets that's the author; incidents carry no user to judge.
    const target = await this.caseTarget(kase);
    if (target) {
      await this.governance.assertSheriffTargetable(covering, target, { caseId });
      // Anti-retaliation — while an appeal against this officer's prior
      // action is under independent review, further enforcement on the
      // appellant pauses. Independence without this brake would be
      // theoretical: the accused sheriff could simply escalate pressure.
      const pendingAppeal = await this.prisma.appeal.findFirst({
        where: {
          userId: target.userId, status: 'OPEN',
          action: { moderatorId: userId },
        },
        select: { id: true },
      });
      if (pendingAppeal) {
        throw new ForbiddenException(
          'This account has an appeal under independent review against your action — enforcement on them is paused',
        );
      }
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

    // Duration guardrails — a sheriff's restriction is always temporary:
    // expiry required, capped; nothing auto-extends (a follow-up is a new
    // audited action, not a silent extension).
    if (dto.kind === 'ACCOUNT_RESTRICTION') {
      if (!target) {
        throw new BadRequestException('ACCOUNT_RESTRICTION needs a case with a targetable account');
      }
      if (!dto.expiresAt) {
        throw new BadRequestException('Community restrictions must expire — expiresAt is required');
      }
      const exp = new Date(dto.expiresAt);
      if (Number.isNaN(exp.getTime()) || exp.getTime() <= Date.now()) {
        throw new BadRequestException('expiresAt must be a future timestamp');
      }
      if (exp.getTime() > Date.now() + SHERIFF_MAX_RESTRICTION_DAYS * 86400e3) {
        throw new BadRequestException(`Community restrictions cap at ${SHERIFF_MAX_RESTRICTION_DAYS} days`);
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
        // The sheriff's Level-4 stays inside the commission's node — a
        // CommunityRestriction, never a platform-wide UserRestriction.
        ...(dto.kind === 'ACCOUNT_RESTRICTION' && target
          ? {
              communityRestriction: {
                userId: target.userId,
                commissionId: covering.id,
                level: covering.level,
                countryId: covering.countryId,
                adminAreaId: covering.adminAreaId,
                localityId: covering.localityId,
              },
            }
          : {}),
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
      // Lift any community restriction this case imposed — reversal is
      // symmetric: the scoped sanction dies with the reversed action.
      await tx.communityRestriction.updateMany({
        where: { caseId: link.caseId, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: actor.id },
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

    await this.emit('governance.action_reversed', link.commissionId, {
      audience: 'users', userIds: [link.commission.userId],
      title: 'A sheriff action was reversed',
      body: `Oversight reversed your ${link.action.kind.toLowerCase().replace(/_/g, ' ')} action: ${reason}`,
      key: 'gov:action-reversed', targetType: 'COMMISSION', targetId: link.commissionId,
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
    const now = new Date();
    const [user, commissions] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true, handle: true,
          profile: { select: { displayName: true, avatarUrl: true } },
        },
      }),
      this.prisma.sheriffCommission.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          country: { select: { name: true, iso2: true } },
          adminArea: { select: { name: true } },
          locality: { select: { name: true } },
          election: { select: { id: true, name: true, certifiedAt: true, votingOpenAt: true } },
        },
      }),
    ]);
    if (!user) throw new NotFoundException('User not found');
    // The winning candidacy's public statement + the commission's public
    // notices — only for elected/live commissions.
    const electionIds = commissions.map((c) => c.election?.id).filter((x): x is string => !!x);
    const activeIds = commissions
      .filter((c) => c.status === 'ACTIVE' && c.termEndsAt > now)
      .map((c) => c.id);
    const [candidacies, announcements] = await Promise.all([
      electionIds.length ? this.prisma.electionCandidacy.findMany({
        where: { electionId: { in: electionIds }, userId, status: 'ACCEPTED' },
        select: { electionId: true, statement: true },
      }) : Promise.resolve([]),
      activeIds.length ? this.prisma.communityAnnouncement.findMany({
        where: {
          commissionId: { in: activeIds },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: { createdAt: 'desc' }, take: 20,
        select: { id: true, commissionId: true, body: true, createdAt: true, expiresAt: true, level: true },
      }) : Promise.resolve([]),
    ]);
    const statementByElection = new Map(candidacies.map((c) => [c.electionId, c.statement]));
    const noticesByComm = new Map<string, typeof announcements>();
    for (const a of announcements) {
      noticesByComm.set(a.commissionId, [...(noticesByComm.get(a.commissionId) ?? []), a]);
    }
    const live = commissions.filter((c) => c.status === 'ACTIVE' && c.termEndsAt > now);
    return {
      holder: {
        id: user.id, handle: user.handle,
        displayName: user.profile?.displayName ?? null,
        avatarUrl: user.profile?.avatarUrl ?? null,
      },
      // The badge is derived from the live record — never stored, so it
      // disappears the moment the appointment ends. CARETAKER wins over
      // ELECTED only when every live commission is caretaker.
      badge: live.length === 0
        ? null
        : live.every((c) => c.isCaretaker) ? 'CARETAKER' : 'ELECTED',
      commissions: commissions.map((c) => ({
        id: c.id, level: c.level, status: c.status,
        isCaretaker: c.isCaretaker,
        badge: c.status === 'ACTIVE' && c.termEndsAt > now
          ? (c.isCaretaker ? 'CARETAKER' : 'ELECTED') : null,
        commissionRef: c.commissionRef, certificationRef: c.certificationRef,
        termStartAt: c.termStartAt, termEndsAt: c.termEndsAt,
        country: c.country?.name ?? null, countryIso: c.country?.iso2 ?? null,
        adminArea: c.adminArea?.name ?? null, locality: c.locality?.name ?? null,
        electionId: c.election?.id ?? null, electionName: c.election?.name ?? null,
        electionAt: c.election?.certifiedAt ?? c.election?.votingOpenAt ?? null,
        statement: c.election ? (statementByElection.get(c.election.id) ?? null) : null,
        announcements: noticesByComm.get(c.id) ?? [],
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
      select: {
        caseId: true, actionId: true, createdAt: true, reversedAt: true,
        action: { select: { kind: true } },
      },
    });
    const byKind: Record<string, number> = {};
    for (const a of actions) byKind[a.action.kind] = (byKind[a.action.kind] ?? 0) + 1;
    const reversed = actions.filter((a) => a.reversedAt).length;

    // Case-work aggregates — resolution-oriented, not enforcement-volume.
    // First action on a case is the response-time sample for that case.
    const caseIds = [...new Set(actions.map((a) => a.caseId))];
    const cases = caseIds.length ? await this.prisma.moderationCase.findMany({
      where: { id: { in: caseIds } },
      select: { id: true, createdAt: true, resolvedAt: true },
    }) : [];
    const firstActionAt = new Map<string, number>();
    for (const a of actions) {
      const t = a.createdAt.getTime();
      if ((firstActionAt.get(a.caseId) ?? Infinity) > t) firstActionAt.set(a.caseId, t);
    }
    const responseHours: number[] = [];
    for (const c of cases) {
      const first = firstActionAt.get(c.id);
      if (first !== undefined) responseHours.push((first - c.createdAt.getTime()) / 3600e3);
    }
    const avgResponseHours = responseHours.length
      ? Math.round((responseHours.reduce((s, h) => s + h, 0) / responseHours.length) * 10) / 10
      : null;

    // Appeals against this commission's actions — appellant-favorable
    // outcomes (OVERTURNED / MODIFIED) count as upheld appeals.
    const actionIds = actions.map((a) => a.actionId);
    const appeals = actionIds.length ? await this.prisma.appeal.findMany({
      where: { actionId: { in: actionIds } },
      select: { status: true },
    }) : [];
    const appealsUpheld = appeals.filter((a) => a.status === 'OVERTURNED' || a.status === 'MODIFIED').length;

    return {
      commission,
      // Headline set — what the community page surfaces. Deliberately
      // resolution + oversight metrics, not raw enforcement volume.
      casesHandled: caseIds.length,
      casesResolved: cases.filter((c) => c.resolvedAt).length,
      avgResponseHours,
      appealsFiled: appeals.length,
      appealsUpheld,
      decisionsOverturned: reversed,
      // Detail kept for the full ledger view.
      totalActions: actions.length,
      reversedActions: reversed,
      reversalRate: actions.length ? reversed / actions.length : 0,
      byKind,
    };
  }

  // ---------------------------------------------------------- internals

  private async emit(eventType: string, aggregateId: string, payload: Record<string, unknown>) {
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'GOVERNANCE', aggregateId, eventType,
        payload: payload as Prisma.InputJsonValue,
      },
    }).catch(() => undefined);
  }

  /** Electoral-admin alarm — mirrors ElectionsService.notifyElectoralAdmins. */
  private async notifyElectoralAdmins(subjectId: string, title: string, body: string, dedupeKey: string) {
    await this.emit('governance.admin_alarm', subjectId, {
      audience: 'electoral_admins', title, body, key: dedupeKey,
      targetType: 'ELECTION', targetId: subjectId,
    });
  }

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
