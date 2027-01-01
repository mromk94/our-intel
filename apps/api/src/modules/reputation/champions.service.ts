/**
 * Community distinction titles — time-limited jurisdictional champions.
 *
 * Doctrine:
 *  - Recognition, never authority: a champion gets visibility, nothing
 *    else — this module never touches roles, permissions or moderation.
 *  - Immutable terms: `@@unique(titleId, scope, scopeId, periodStart)`
 *    means one champion per jurisdiction per selection window — a new
 *    holder can never overwrite an existing one. Transitions only move
 *    status: UPCOMING → ACTIVE → COMPLETED → HISTORICAL (+ REVOKED by
 *    documented review). Completed periods are never silently edited.
 *  - Selection is earned, not lifetime: configurable period points +
 *    qualifying/validated floors + trust threshold + integrity gate —
 *    the same standing facts ranks/badges use, windowed to the period.
 *  - Jurisdiction is validated against real geography and denormalized
 *    at award time — no cross-jurisdiction misrepresentation.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type ChampionPeriodKind,
  type ChampionTerm,
  type DistinctionTitle,
  type LeaderboardScope,
  type User,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { visibilityRule } from './reputation.service';

type Tx = Prisma.TransactionClient;
type TermWithTitle = ChampionTerm & { title: DistinctionTitle };

export interface ChampionCriteria {
  minPoints?: number;
  minQualifyingContributions?: number;
  minValidated?: number;
  minTrust?: string;
  tieBreakers?: Array<'qualifying' | 'validated' | 'earliest' | 'handle'>;
}

const DEFAULT_CRITERIA: Required<Omit<ChampionCriteria, 'tieBreakers'>> & { tieBreakers: string[] } = {
  minPoints: 0,
  minQualifyingContributions: 1,
  minValidated: 0,
  minTrust: 'NEW_RECORD',
  tieBreakers: ['qualifying', 'earliest', 'handle'],
};

const TRUST_ORDER = ['NEW_RECORD', 'DEVELOPING', 'ESTABLISHED', 'RELIABLE', 'HIGHLY_RELIABLE'];
const DAY = 86_400_000;

interface JurisdictionScore {
  userId: string;
  points: number;
  qualifying: number;
  validated: number;
  earliest: Date;
  trustLabel: string;
}

@Injectable()
export class ChampionsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- geography ---------------------------------------------------------------

  /**
   * Validate scopeId against the real geography tables and denormalize
   * display labels — a term's jurisdiction can never be rewritten later.
   */
  private async jurisdiction(
    tx: Tx | PrismaService,
    scope: LeaderboardScope,
    scopeId: string,
  ) {
    if (scope === 'GLOBAL') throw new BadRequestException('Titles are jurisdictional — never global');
    if (scope === 'COUNTRY') {
      const c = await tx.country.findUnique({ where: { id: scopeId }, select: { id: true, name: true } });
      if (!c) throw new BadRequestException('Unknown country');
      return { scope, scopeId, labels: { countryId: c.id, country: c.name } };
    }
    if (scope === 'ADMIN_AREA') {
      const a = await tx.administrativeArea.findUnique({
        where: { id: scopeId },
        select: { id: true, name: true, country: { select: { id: true, name: true } } },
      });
      if (!a) throw new BadRequestException('Unknown administrative area');
      return {
        scope, scopeId,
        labels: { countryId: a.country.id, country: a.country.name, adminAreaId: a.id, adminArea: a.name },
      };
    }
    const l = await tx.locality.findUnique({
      where: { id: scopeId },
      select: {
        id: true, name: true,
        adminArea: { select: { id: true, name: true, country: { select: { id: true, name: true } } } },
      },
    });
    if (!l || !l.adminArea) throw new BadRequestException('Unknown locality');
    return {
      scope, scopeId,
      labels: {
        countryId: l.adminArea.country.id, country: l.adminArea.country.name,
        adminAreaId: l.adminArea.id, adminArea: l.adminArea.name,
        localityId: l.id, locality: l.name,
      },
    };
  }

  /** The selection window for a period kind ending at `at`. */
  periodWindow(kind: ChampionPeriodKind, customDays: number | null, at = new Date()) {
    const start = new Date(at);
    switch (kind) {
      case 'WEEKLY': {
        const day = (start.getUTCDay() + 6) % 7;
        start.setUTCHours(0, 0, 0, 0);
        start.setUTCDate(start.getUTCDate() - day);
        return { start, end: new Date(start.getTime() + 7 * DAY) };
      }
      case 'QUARTERLY': {
        const q = Math.floor(start.getUTCMonth() / 3) * 3;
        start.setUTCMonth(q, 1);
        start.setUTCHours(0, 0, 0, 0);
        return { start, end: new Date(Date.UTC(start.getUTCFullYear(), q + 3, 1)) };
      }
      case 'CUSTOM': {
        const days = customDays ?? 30;
        const end = at;
        return { start: new Date(end.getTime() - days * DAY), end };
      }
      case 'MONTHLY':
      default:
        start.setUTCDate(1);
        start.setUTCHours(0, 0, 0, 0);
        return {
          start,
          end: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)),
        };
    }
  }

  // ---- selection -----------------------------------------------------------------

  /**
   * Score a jurisdiction's window — per-user period points, qualifying
   * and validated counts, earliest contribution, trust label. Reuses the
   * same server-side contribution geography leaderboards trust.
   */
  private async scoreJurisdiction(
    tx: Tx, scope: LeaderboardScope, scopeId: string,
    start: Date, end: Date,
  ): Promise<JurisdictionScore[]> {
    const where: Prisma.CivicContributionWhereInput = {
      status: 'EVALUATED',
      createdAt: { gte: start, lt: end },
      ...(scope === 'COUNTRY' ? { countryId: scopeId } : {}),
      ...(scope === 'ADMIN_AREA' ? { adminAreaId: scopeId } : {}),
      ...(scope === 'LOCALITY' ? { localityId: scopeId } : {}),
    };
    const contributions = await tx.civicContribution.findMany({
      where,
      select: { userId: true, contributionType: true, awardedPoints: true, createdAt: true },
    });
    const userIds = [...new Set(contributions.map((c) => c.userId))];
    const [accounts, assessments] = await Promise.all([
      tx.reputationAccount.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, leaderboardOptOut: true, trustLabel: true },
      }),
      tx.trustAssessment.findMany({
        where: { userId: { in: userIds } },
        orderBy: { computedAt: 'desc' },
        distinct: ['userId'],
        select: { userId: true, leaderboardEligible: true, label: true },
      }),
    ]);
    const optOut = new Set(accounts.filter((a) => a.leaderboardOptOut).map((a) => a.userId));
    const eligible = new Map(assessments.map((a) => [a.userId, a.leaderboardEligible]));
    const trustOf = new Map(assessments.map((a) => [a.userId, a.label ?? 'New Record']));

    const scores = new Map<string, JurisdictionScore>();
    for (const c of contributions) {
      if (optOut.has(c.userId) || eligible.get(c.userId) === false) continue;
      const s = scores.get(c.userId) ?? {
        userId: c.userId, points: 0, qualifying: 0, validated: 0,
        earliest: c.createdAt, trustLabel: trustOf.get(c.userId) ?? 'New Record',
      };
      if (c.awardedPoints > 0) {
        s.points += c.awardedPoints;
        s.qualifying += 1;
        if (c.contributionType === 'REPORT_VALIDATED') s.validated += 1;
        if (c.createdAt < s.earliest) s.earliest = c.createdAt;
      }
      scores.set(c.userId, s);
    }
    return [...scores.values()];
  }

  /** Apply the configured gates — every candidate must clear all of them. */
  private qualify(s: JurisdictionScore, c: Required<Omit<ChampionCriteria, 'tieBreakers'>>) {
    return (
      s.points >= c.minPoints &&
      s.qualifying >= c.minQualifyingContributions &&
      s.validated >= c.minValidated &&
      TRUST_ORDER.indexOf(this.trustKey(s.trustLabel)) >= TRUST_ORDER.indexOf(c.minTrust)
    );
  }

  private trustKey(label: string) {
    return label.toUpperCase().replace(/\s+/g, '_');
  }

  /**
   * Select the champion for a jurisdiction + period — the engine path.
   * Idempotent per window: the unique key refuses a second champion for
   * the same period (P2002 → already-awarded).
   */
  async select(input: {
    titleKey?: string; scope: LeaderboardScope; scopeId: string;
    periodKind?: ChampionPeriodKind; at?: Date;
  }) {
    const title = await this.prisma.distinctionTitle.findFirst({
      where: { key: input.titleKey ?? 'community-champion', active: true },
    });
    if (!title) throw new NotFoundException('Distinction title not found');
    const at = input.at ?? new Date();
    const kind = input.periodKind ?? title.periodKind;
    const window = this.periodWindow(kind, title.customDays, at);
    const criteria = { ...DEFAULT_CRITERIA, ...((title.criteria ?? {}) as ChampionCriteria) } as Required<Omit<ChampionCriteria,'tieBreakers'>> & { tieBreakers: string[] };

    return this.selectInTransaction(input, title, kind, window, criteria, at).catch((e) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('A champion was already selected for this period');
      }
      throw e;
    });
  }

  private selectInTransaction(
    input: { scope: LeaderboardScope; scopeId: string },
    title: DistinctionTitle,
    kind: ChampionPeriodKind,
    window: { start: Date; end: Date },
    criteria: Required<Omit<ChampionCriteria, 'tieBreakers'>> & { tieBreakers: string[] },
    at: Date,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const geo = await this.jurisdiction(tx, input.scope, input.scopeId);
      const scores = await this.scoreJurisdiction(tx, input.scope, input.scopeId, window.start, window.end);
      const qualified = scores.filter((s) => this.qualify(s, criteria));
      if (qualified.length === 0) {
        return { awarded: false, reason: 'no_qualified_candidate', window };
      }
      const handles = new Map(
        (await tx.user.findMany({
          where: { id: { in: qualified.map((s) => s.userId) } },
          select: { id: true, handle: true },
        })).map((u) => [u.id, u.handle]),
      );
      qualified.sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        for (const tb of criteria.tieBreakers) {
          if (tb === 'qualifying' && b.qualifying !== a.qualifying) return b.qualifying - a.qualifying;
          if (tb === 'validated' && b.validated !== a.validated) return b.validated - a.validated;
          if (tb === 'earliest' && a.earliest.getTime() !== b.earliest.getTime()) return a.earliest.getTime() - b.earliest.getTime();
          if (tb === 'handle') {
            const cmp = (handles.get(a.userId) ?? '').localeCompare(handles.get(b.userId) ?? '');
            if (cmp !== 0) return cmp;
          }
        }
        return a.userId.localeCompare(b.userId);
      });
      const winner = qualified[0];
      const nowInside = at >= window.start && at < window.end;
      const term = await tx.championTerm.create({
        data: {
          titleId: title.id,
          userId: winner.userId,
          status: nowInside ? 'ACTIVE' : 'UPCOMING',
          scope: input.scope,
          scopeId: input.scopeId,
          jurisdiction: geo.labels as unknown as Prisma.InputJsonValue,
          periodStart: window.start,
          periodEnd: window.end,
          termStart: window.start,
          termEnd: window.end,
          rankingSnapshot: {
            top: qualified.slice(0, 10).map((s, i) => ({
              rank: i + 1, userId: s.userId, handle: handles.get(s.userId),
              points: s.points, qualifying: s.qualifying, validated: s.validated,
            })),
          } as unknown as Prisma.InputJsonValue,
          evidence: {
            criteria,
            checks: {
              minPoints: { required: criteria.minPoints, actual: winner.points, met: true },
              minQualifyingContributions: { required: criteria.minQualifyingContributions, actual: winner.qualifying, met: true },
              minValidated: { required: criteria.minValidated, actual: winner.validated, met: true },
              minTrust: { required: criteria.minTrust, actual: winner.trustLabel, met: true },
            },
          } as unknown as Prisma.InputJsonValue,
          awardEvent: { type: 'selection', algorithm: 'v1' } as unknown as Prisma.InputJsonValue,
          titleVersion: title.version,
        },
        include: { title: true },
      });
      // Succession — the new live term closes out the previous holder's
      // COMPLETED term to HISTORICAL. Prior rows are never overwritten.
      if (term.status === 'ACTIVE') {
        await tx.championTerm.updateMany({
          where: {
            titleId: title.id, scope: input.scope, scopeId: input.scopeId,
            status: 'COMPLETED', id: { not: term.id },
          },
          data: { status: 'HISTORICAL' },
        });
      }
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'REPUTATION',
          aggregateId: winner.userId,
          eventType: 'reputation.champion_awarded',
          payload: {
            key: `champion:${term.id}`,
            audience: 'users',
            userIds: [winner.userId],
            title: `${title.name}: ${geo.labels.locality ?? geo.labels.adminArea ?? geo.labels.country}`,
            body: `You are the ${title.name} for this period.`,
            targetType: 'USER',
            targetId: winner.userId,
          },
        },
      });
      return { awarded: true, term: this.presentTerm(term), runnerUps: qualified.length - 1, window };
    });
  }

  /**
   * Manual award — audited administrative path. Self-award forbidden;
   * backdated selections are marked + audited, never silent.
   */
  async grant(admin: User, input: {
    titleKey?: string; scope: LeaderboardScope; scopeId: string; userId: string;
    periodStart: string; periodEnd: string; reason: string;
  }) {
    if (!input.reason?.trim()) throw new BadRequestException('An award reason is required');
    if (admin.id === input.userId) throw new ForbiddenException('You cannot award a title to yourself');
    const title = await this.prisma.distinctionTitle.findFirst({
      where: { key: input.titleKey ?? 'community-champion' },
    });
    if (!title) throw new NotFoundException('Distinction title not found');
    const periodStart = new Date(input.periodStart);
    const periodEnd = new Date(input.periodEnd);
    if (isNaN(periodStart.getTime()) || isNaN(periodEnd.getTime()) || periodEnd <= periodStart) {
      throw new BadRequestException('periodStart/periodEnd must be a valid interval');
    }
    const now = new Date();
    const backdated = periodEnd < now;
    return this.prisma.$transaction(async (tx) => {
      const geo = await this.jurisdiction(tx, input.scope, input.scopeId);
      const duplicate = await tx.championTerm.findFirst({
        where: { titleId: title.id, scope: input.scope, scopeId: input.scopeId, periodStart },
      });
      if (duplicate) throw new BadRequestException('A champion already exists for that period');
      const term = await tx.championTerm.create({
        data: {
          titleId: title.id,
          userId: input.userId,
          status: now >= periodStart && now < periodEnd ? 'ACTIVE' : periodEnd <= now ? 'COMPLETED' : 'UPCOMING',
          scope: input.scope, scopeId: input.scopeId,
          jurisdiction: geo.labels as unknown as Prisma.InputJsonValue,
          periodStart, periodEnd, termStart: periodStart, termEnd: periodEnd,
          awardEvent: {
            type: 'admin_grant', actorId: admin.id,
            backdated, reason: input.reason.trim(),
          } as unknown as Prisma.InputJsonValue,
          awardedById: admin.id,
          titleVersion: title.version,
        },
        include: { title: true },
      });
      if (term.status === 'ACTIVE') {
        await tx.championTerm.updateMany({
          where: {
            titleId: title.id, scope: input.scope, scopeId: input.scopeId,
            status: 'COMPLETED', id: { not: term.id },
          },
          data: { status: 'HISTORICAL' },
        });
      }
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'REPUTATION',
          aggregateId: input.userId,
          eventType: 'reputation.champion_awarded',
          payload: {
            key: `champion:${term.id}`, audience: 'users', userIds: [input.userId],
            title: `${title.name}: ${geo.labels.locality ?? geo.labels.adminArea ?? geo.labels.country}`,
            body: `You've been named ${title.name}.`,
            targetType: 'USER', targetId: input.userId,
          },
        },
      });
      await this.auditIn(tx, admin, 'reputation.champion_grant', term.id, {
        userId: input.userId, scope: input.scope, scopeId: input.scopeId,
        periodStart, periodEnd, backdated, reason: input.reason,
      });
      return term;
    });
  }

  /** Documented revocation — any non-revoked term, audited, private reason. */
  async revoke(admin: User, termId: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('A revocation reason is required');
    return this.prisma.$transaction(async (tx) => {
      const term = await tx.championTerm.findUnique({ where: { id: termId }, include: { title: true } });
      if (!term) throw new NotFoundException('Term not found');
      if (term.status === 'REVOKED') throw new BadRequestException('Term is already revoked');
      const updated = await tx.championTerm.update({
        where: { id: termId },
        data: {
          status: 'REVOKED', revokedAt: new Date(),
          revokedById: admin.id, revokeReason: reason.trim(),
        },
      });
      await this.auditIn(tx, admin, 'reputation.champion_revoke', term.titleId, {
        termId, userId: term.userId, scope: term.scope, scopeId: term.scopeId, reason,
      });
      return updated;
    });
  }

  /** Clock sweep — UPCOMING→ACTIVE on term start, ACTIVE→COMPLETED on end. */
  async sweep(now = new Date()) {
    const activated = await this.prisma.championTerm.updateMany({
      where: { status: 'UPCOMING', termStart: { lte: now }, termEnd: { gt: now } },
      data: { status: 'ACTIVE' },
    });
    const completed = await this.prisma.championTerm.updateMany({
      where: { status: 'ACTIVE', termEnd: { lte: now } },
      data: { status: 'COMPLETED', completedAt: now },
    });
    return { activated: activated.count, completed: completed.count };
  }

  // ---- reads ----------------------------------------------------------------------

  /**
   * The public jurisdiction wall — current champion first, then previous
   * champions newest-first with their periods. Former titles stay
   * permanently visible; revoked terms are hidden (reason never public).
   */
  async board(scope: LeaderboardScope, scopeId: string) {
    if (!(await visibilityRule(this.prisma)).champions) {
      throw new NotFoundException('Champion walls are currently private');
    }
    if (scope === 'GLOBAL') throw new BadRequestException('Titles are jurisdictional');
    await this.jurisdiction(this.prisma, scope, scopeId); // validates existence
    const terms = await this.prisma.championTerm.findMany({
      where: { scope, scopeId, status: { in: ['UPCOMING', 'ACTIVE', 'COMPLETED', 'HISTORICAL'] } },
      include: {
        title: { select: { key: true, name: true, artwork: true } },
        user: {
          select: {
            id: true, handle: true,
            profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
          },
        },
      },
      orderBy: [{ status: 'asc' }, { periodStart: 'desc' }],
    });
    const current = terms.find((t) => t.status === 'ACTIVE' || t.status === 'UPCOMING') ?? null;
    const previous = terms.filter((t) => t.id !== current?.id);
    return {
      scope, scopeId,
      current: current ? this.presentPublic(current) : null,
      previous: previous.map((t) => this.presentPublic(t)),
    };
  }

  /** A user's own championship record — permanent, all statuses. */
  async mine(userId: string) {
    const terms = await this.prisma.championTerm.findMany({
      where: { userId },
      include: { title: { select: { key: true, name: true, artwork: true } } },
      orderBy: { periodStart: 'desc' },
    });
    return terms.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      jurisdiction: t.jurisdiction,
      period: { start: t.periodStart, end: t.periodEnd },
      term: { start: t.termStart, end: t.termEnd },
      evidence: t.evidence,
      // Owners see their own revocation reason; the public never does.
      revokeReason: t.revokeReason,
    }));
  }

  /** Admin term listing — full rows incl. private fields. */
  terms(q: { scope?: LeaderboardScope; scopeId?: string; status?: string }) {
    return this.prisma.championTerm.findMany({
      where: {
        ...(q.scope ? { scope: q.scope } : {}),
        ...(q.scopeId ? { scopeId: q.scopeId } : {}),
        ...(q.status ? { status: q.status as ChampionTerm['status'] } : {}),
      },
      include: {
        title: { select: { key: true, name: true } },
        user: { select: { id: true, handle: true } },
        awardedBy: { select: { id: true, handle: true } },
      },
      orderBy: { periodStart: 'desc' },
      take: 200,
    });
  }

  // ---- presentation -----------------------------------------------------------------

  private presentTerm(term: TermWithTitle) {
    return {
      id: term.id,
      title: { key: term.title.key, name: term.title.name },
      userId: term.userId,
      status: term.status,
      scope: term.scope, scopeId: term.scopeId,
      jurisdiction: term.jurisdiction,
      period: { start: term.periodStart, end: term.periodEnd },
      term: { start: term.termStart, end: term.termEnd },
      rankingSnapshot: term.rankingSnapshot,
      evidence: term.evidence,
      awardEvent: term.awardEvent,
      titleVersion: term.titleVersion,
    };
  }

  /** Public DTO — holder profile + recognition period + achievement.
   *  Never leaks the revocation reason or raw coordinates. */
  private presentPublic(term: ChampionTerm & {
    title: { key: string; name: string; artwork: unknown };
    user: { id: string; handle: string; profile: { displayName: string; avatarUrl: string | null; isVerified: boolean } | null };
  }) {
    const snap = term.rankingSnapshot as { top?: Array<{ userId: string; points: number }> } | null;
    const standing = snap?.top?.find((t) => t.userId === term.userId);
    const artwork = (term.title.artwork ?? {}) as Record<string, string>;
    return {
      id: term.id,
      title: { key: term.title.key, name: term.title.name, artwork: artwork[term.status.toLowerCase()] ?? artwork['active'] ?? null },
      holder: {
        id: term.user.id,
        handle: term.user.handle,
        displayName: term.user.profile?.displayName ?? null,
        avatarUrl: term.user.profile?.avatarUrl ?? null,
        verified: term.user.profile?.isVerified ?? false,
      },
      status: term.status,
      jurisdiction: term.jurisdiction,
      period: { start: term.periodStart, end: term.periodEnd },
      achievement: standing ? { points: standing.points } : null,
    };
  }

  private auditIn(tx: Tx, admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return tx.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'champion_term', targetId, metadata },
    });
  }
}
