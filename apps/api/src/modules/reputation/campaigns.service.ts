/**
 * Civic Seasons & Campaigns — time-boxed competitive engagement.
 *
 * Doctrine:
 *  - Campaigns score QUALIFYING ledger events only — status EVALUATED
 *    with awardedPoints > 0. Severity, sensationalism, unverified
 *    accusations, duplicates and raw volume can never rank: the ledger
 *    already prices them at zero.
 *  - pointMultiplier shapes the CAMPAIGN score only — the real point
 *    ledger is never multiplied.
 *  - Lifecycle is guarded (DRAFT→SCHEDULED→ACTIVE→PAUSED/COMPLETED/
 *    CANCELLED); closure writes an immutable winners archive and can
 *    never be redone.
 *  - Celebratory, never coercive: copy celebrates participation; the
 *    safety contract is the ledger's, not the campaign's.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Campaign, type ContributionType, type User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BadgesService } from './badges.service';
import { visibilityRule } from './reputation.service';

type Tx = Prisma.TransactionClient;

const TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['SCHEDULED', 'CANCELLED'],
  SCHEDULED: ['ACTIVE', 'CANCELLED'],
  ACTIVE: ['PAUSED', 'COMPLETED', 'CANCELLED'],
  PAUSED: ['ACTIVE', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

const CAMPAIGN_TYPES = new Set([
  'MONTHLY_SEASON', 'QUARTERLY_AWARDS', 'NATIONAL_CAMPAIGN', 'REGIONAL_CAMPAIGN',
  'LOCAL_COMPETITION', 'CULTURAL_HERITAGE', 'AWARENESS_CAMPAIGN',
]);

const RANK_BY = new Set(['points', 'count', 'validated']);
const MAX_AUDIENCE = 500;

interface Eligibility {
  minTrust?: string;
  minAccountDays?: number;
  minQualifyingContributions?: number;
}

const TRUST_ORDER = ['NEW_RECORD', 'DEVELOPING', 'ESTABLISHED', 'TRUSTED', 'VETERAN'];

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly badges: BadgesService,
  ) {}

  // ---------------------------------------------------------------------
  // Member reads
  // ---------------------------------------------------------------------

  private present(c: Campaign & { entries?: { userId: string }[]; awards?: unknown[] }) {
    return {
      key: c.key, type: c.type, name: c.name, description: c.description,
      scope: c.scope, startsAt: c.startsAt, endsAt: c.endsAt,
      pointMultiplier: c.pointMultiplier, rankBy: c.rankBy,
      winnerCount: c.winnerCount, status: c.status, version: c.version,
      entrants: c.entries ? new Set(c.entries.map((e) => e.userId)).size : undefined,
      winners: c.awards?.length,
      jurisdiction: {
        countryId: c.countryId, adminAreaId: c.adminAreaId, localityId: c.localityId,
      },
    };
  }

  /** Discovery — visible campaigns, soonest-ending first. */
  async list(userId: string, status?: string) {
    if (!(await visibilityRule(this.prisma)).campaigns) {
      throw new NotFoundException('Campaigns are currently private');
    }
    const rows = await this.prisma.campaign.findMany({
      where: {
        visibility: 'PUBLIC',
        status: status
          ? (status.toUpperCase() as never)
          : { in: ['ACTIVE', 'SCHEDULED', 'PAUSED', 'COMPLETED'] },
      },
      include: { entries: { select: { userId: true } } },
      orderBy: [{ status: 'asc' }, { endsAt: 'asc' }],
      take: 50,
    });
    const myEntries = await this.prisma.campaignEntry.findMany({
      where: { userId, campaignId: { in: rows.map((r) => r.id) } },
      select: { campaignId: true, rank: true, score: true },
    });
    const mine = new Map(myEntries.map((e) => [e.campaignId, e]));
    return rows.map((c) => ({
      ...this.present(c),
      mine: mine.get(c.id)
        ? { rank: mine.get(c.id)!.rank, score: mine.get(c.id)!.score }
        : null,
    }));
  }

  /** Detail — standings + own position + winners when closed. */
  async detail(userId: string, key: string) {
    if (!(await visibilityRule(this.prisma)).campaigns) {
      throw new NotFoundException('Campaigns are currently private');
    }
    const c = await this.prisma.campaign.findUnique({
      where: { key },
      include: {
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
        awards: {
          orderBy: { rank: 'asc' },
          include: { user: { select: { handle: true, profile: { select: { displayName: true } } } } },
        },
      },
    });
    if (!c || (c.visibility !== 'PUBLIC' && c.status === 'DRAFT')) {
      throw new NotFoundException('Campaign not found');
    }
    const entries = await this.prisma.campaignEntry.findMany({
      where: { campaignId: c.id },
      orderBy: { rank: 'asc' }, take: 100,
      include: { user: { select: { handle: true, profile: { select: { displayName: true } } } } },
    });
    const mine = entries.find((e) => e.userId === userId)
      ?? await this.prisma.campaignEntry.findFirst({ where: { campaignId: c.id, userId } });
    return {
      ...this.present(c as never),
      jurisdictionLabel: [c.locality?.name ?? c.adminArea?.name, c.country?.name]
        .filter(Boolean).join(', ') || 'Global',
      eligibility: c.eligibility,
      scoring: c.scoring,
      winnerBadgeKey: c.winnerBadgeKey,
      participantBadgeKey: c.participantBadgeKey,
      standings: entries.map((e) => ({
        rank: e.rank, score: Math.round(e.score * 100) / 100,
        qualifyingCount: e.qualifyingCount,
        handle: e.user.profile?.displayName ?? e.user.handle,
        me: e.userId === userId,
      })),
      mine: mine ? { rank: mine.rank, score: Math.round(mine.score * 100) / 100, qualifyingCount: mine.qualifyingCount } : null,
      winners: c.awards.map((a) => ({
        rank: a.rank,
        handle: a.user.profile?.displayName ?? a.user.handle,
        note: a.note,
      })),
    };
  }

  /** Winners archive — completed campaigns keep their results forever. */
  async archive() {
    if (!(await visibilityRule(this.prisma)).campaigns) {
      throw new NotFoundException('Campaigns are currently private');
    }
    const rows = await this.prisma.campaign.findMany({
      where: { status: 'COMPLETED' },
      orderBy: { endsAt: 'desc' }, take: 50,
      include: {
        awards: {
          orderBy: { rank: 'asc' },
          include: { user: { select: { handle: true, profile: { select: { displayName: true } } } } },
        },
      },
    });
    return rows.map((c) => ({
      key: c.key, type: c.type, name: c.name,
      endsAt: c.endsAt, winnerCount: c.winnerCount,
      winners: c.awards.map((a) => ({
        rank: a.rank, handle: a.user.profile?.displayName ?? a.user.handle,
      })),
    }));
  }

  // ---------------------------------------------------------------------
  // Scoring — qualifying ledger events only, integrity-gated
  // ---------------------------------------------------------------------

  private scopeWhere(c: Campaign): Prisma.CivicContributionWhereInput {
    switch (c.scope) {
      case 'COUNTRY': return { countryId: c.countryId };
      case 'ADMIN_AREA': return { adminAreaId: c.adminAreaId };
      case 'LOCALITY': return { localityId: c.localityId };
      default: return {};
    }
  }

  private trustOk(label: string | null | undefined, min?: string) {
    if (!min) return true;
    if (!label) return false;
    const i = TRUST_ORDER.indexOf(label);
    return i >= 0 && i >= TRUST_ORDER.indexOf(min);
  }

  /**
   * (Re)materialize standings. Only qualifying events count; integrity +
   * privacy gates are the ledger/boards ones — opt-outs and
   * ineligible-by-assessment users never rank.
   */
  async compute(key: string, tx?: Tx, at = new Date()) {
    const run = async (t: Tx) => {
      const c = await t.campaign.findUnique({ where: { key } });
      if (!c) throw new NotFoundException('Campaign not found');
      const elig = (c.eligibility ?? {}) as Eligibility;
      const scoring = (c.scoring ?? {}) as { types?: ContributionType[] };
      const now = at;
      const contributions = await t.civicContribution.findMany({
        where: {
          status: 'EVALUATED',
          awardedPoints: { gt: 0 },
          createdAt: { gte: c.startsAt, lt: c.endsAt < now ? c.endsAt : now },
          ...(scoring.types?.length ? { contributionType: { in: scoring.types } } : {}),
          ...this.scopeWhere(c),
        },
        select: { userId: true, contributionType: true, awardedPoints: true, createdAt: true },
      });
      const userIds = [...new Set(contributions.map((x) => x.userId))];
      const [accounts, assessments, users] = await Promise.all([
        t.reputationAccount.findMany({
          where: { userId: { in: userIds } },
          select: { userId: true, leaderboardOptOut: true, trustLabel: true },
        }),
        t.trustAssessment.findMany({
          where: { userId: { in: userIds } },
          orderBy: { computedAt: 'desc' }, distinct: ['userId'],
          select: { userId: true, leaderboardEligible: true, label: true },
        }),
        t.user.findMany({ where: { id: { in: userIds } }, select: { id: true, createdAt: true, handle: true } }),
      ]);
      const accOf = new Map(accounts.map((a) => [a.userId, a]));
      const assessOf = new Map(assessments.map((a) => [a.userId, a]));
      const userOf = new Map(users.map((u) => [u.id, u]));

      const scores = new Map<string, { score: number; qualifying: number; validated: number; earliest: Date }>();
      for (const x of contributions) {
        const acc = accOf.get(x.userId);
        if (acc?.leaderboardOptOut) continue;
        if (assessOf.get(x.userId)?.leaderboardEligible === false) continue;
        // Campaign eligibility — standing gates, never raw volume.
        const label = assessOf.get(x.userId)?.label ?? acc?.trustLabel ?? null;
        if (!this.trustOk(label, elig.minTrust)) continue;
        if (elig.minAccountDays) {
          const days = (now.getTime() - (userOf.get(x.userId)?.createdAt.getTime() ?? now.getTime())) / 86_400_000;
          if (days < elig.minAccountDays) continue;
        }
        const s = scores.get(x.userId) ?? { score: 0, qualifying: 0, validated: 0, earliest: x.createdAt };
        s.qualifying += 1;
        s.score += x.awardedPoints * c.pointMultiplier;
        if (x.contributionType === 'REPORT_VALIDATED') s.validated += 1;
        if (x.createdAt < s.earliest) s.earliest = x.createdAt;
        scores.set(x.userId, s);
      }

      const rows = [...scores.entries()]
        .filter(([, s]) => s.qualifying >= (elig.minQualifyingContributions ?? 1) && s.score > 0)
        .sort((a, b) => {
          const key = (s: (typeof a)[1]) =>
            c.rankBy === 'count' ? s.qualifying : c.rankBy === 'validated' ? s.validated : s.score;
          const d = key(b[1]) - key(a[1]);
          if (d !== 0) return d;
          if (b[1].qualifying !== a[1].qualifying) return b[1].qualifying - a[1].qualifying;
          if (a[1].earliest.getTime() !== b[1].earliest.getTime()) return a[1].earliest.getTime() - b[1].earliest.getTime();
          return (userOf.get(a[0])?.handle ?? '').localeCompare(userOf.get(b[0])?.handle ?? '');
        });

      await t.campaignEntry.deleteMany({ where: { campaignId: c.id } });
      for (const [i, [userId, s]] of rows.entries()) {
        await t.campaignEntry.create({
          data: {
            campaignId: c.id, userId,
            score: s.score, rank: i + 1, qualifyingCount: s.qualifying,
          },
        });
        // Milestone — entering the winner tier is worth one notification
        // per campaign, never per refresh.
        if (i < c.winnerCount && c.status === 'ACTIVE') {
          await t.outboxEvent.create({
            data: {
              aggregateType: 'REPUTATION', aggregateId: userId,
              eventType: 'campaign.milestone',
              payload: {
                key: `campaign:${c.id}:placed:${userId}`,
                audience: 'users', userIds: [userId],
                title: `In the winner tier — ${c.name}`,
                body: `You're ranked #${i + 1} in ${c.name}.`,
                targetType: 'USER', targetId: userId,
              },
            },
          });
        }
      }
      return { entrants: rows.length };
    };
    return tx ? run(tx) : this.prisma.$transaction((t) => run(t as Tx));
  }

  // ---------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------

  /**
   * Sweep — SCHEDULED campaigns whose window opened become ACTIVE
   * (+ start notification to in-scope contributors); ACTIVE campaigns
   * past end get finalized: final standings → immutable award archive +
   * badges + completion notifications.
   */
  async sweep(at = new Date()) {
    const started = await this.prisma.campaign.findMany({
      where: { status: 'SCHEDULED', startsAt: { lte: at } },
    });
    for (const c of started) await this.activate(c, at);
    const ended = await this.prisma.campaign.findMany({
      where: { status: 'ACTIVE', endsAt: { lte: at } },
    });
    for (const c of ended) await this.finalize(c.key, at);
    return { activated: started.map((c) => c.key), completed: ended.map((c) => c.key) };
  }

  private async activate(c: Campaign, at: Date) {
    await this.prisma.$transaction(async (tx) => {
      await tx.campaign.update({ where: { id: c.id }, data: { status: 'ACTIVE' } });
      // Notify contributors in scope — the audience is people who can
      // actually participate, never a blind broadcast.
      const contributors = await tx.civicContribution.findMany({
        where: { status: 'EVALUATED', awardedPoints: { gt: 0 }, ...this.scopeWhere(c) },
        select: { userId: true }, distinct: ['userId'], take: MAX_AUDIENCE,
      });
      for (const x of contributors) {
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'REPUTATION', aggregateId: x.userId,
            eventType: 'campaign.started',
            payload: {
              key: `campaign:${c.id}:started:${x.userId}`,
              audience: 'users', userIds: [x.userId],
              title: `Campaign started: ${c.name}`,
              body: `${c.name} is live until ${c.endsAt.toISOString().slice(0, 10)} — your qualifying contributions count.`,
              targetType: 'USER', targetId: x.userId,
            },
          },
        });
      }
    });
  }

  /**
   * Finalize — last compute inside the same transaction, then the
   * immutable winners archive + badge awards + completion notifications.
   * @@unique(campaignId,userId) makes closure structurally once-only.
   */
  async finalize(key: string, at = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.campaign.findUnique({ where: { key }, include: { awards: true } });
      if (!c) throw new NotFoundException('Campaign not found');
      if (c.status === 'COMPLETED') return { key, completed: true, already: true };
      if (c.status === 'CANCELLED' || c.status === 'DRAFT') {
        throw new BadRequestException(`Cannot complete a ${c.status} campaign`);
      }
      const { entrants } = await this.compute(key, tx as Tx, at);
      const top = await tx.campaignEntry.findMany({
        where: { campaignId: c.id }, orderBy: { rank: 'asc' }, take: c.winnerCount,
      });
      for (const e of top) {
        let badgeAwardId: string | null = null;
        if (c.winnerBadgeKey) {
          const award = await this.badges.awardSystem({
            badgeKey: c.winnerBadgeKey, userId: e.userId,
            reason: `Finished #${e.rank} in ${c.name}`,
            issuingEvent: { type: 'campaign_result', campaignId: c.id, rank: e.rank } as Prisma.InputJsonValue,
          }, tx as Tx);
          badgeAwardId = award?.id ?? null;
        }
        try {
          await tx.campaignAward.create({
            data: { campaignId: c.id, userId: e.userId, rank: e.rank, badgeAwardId },
          });
        } catch (err) {
          if ((err as { code?: string }).code !== 'P2002') throw err;
        }
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'REPUTATION', aggregateId: e.userId,
            eventType: 'campaign.awarded',
            payload: {
              key: `campaign:${c.id}:award:${e.userId}`,
              audience: 'users', userIds: [e.userId],
              title: `Campaign result: #${e.rank}`,
              body: `You finished #${e.rank} in ${c.name} — congratulations.`,
              targetType: 'USER', targetId: e.userId,
            },
          },
        });
      }
      // Participant badge + closure notification — every entrant.
      const participants = await tx.campaignEntry.findMany({
        where: { campaignId: c.id }, select: { userId: true },
      });
      for (const e of participants) {
        if (c.participantBadgeKey) {
          await this.badges.awardSystem({
            badgeKey: c.participantBadgeKey, userId: e.userId,
            reason: `Took part in ${c.name}`,
            issuingEvent: { type: 'campaign_participation', campaignId: c.id } as Prisma.InputJsonValue,
          }, tx as Tx);
        }
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'REPUTATION', aggregateId: e.userId,
            eventType: 'campaign.completed',
            payload: {
              key: `campaign:${c.id}:done:${e.userId}`,
              audience: 'users', userIds: [e.userId],
              title: `Campaign closed: ${c.name}`,
              body: `${c.name} has ended — results are in the winners archive.`,
              targetType: 'USER', targetId: e.userId,
            },
          },
        });
      }
      await tx.campaign.update({ where: { id: c.id }, data: { status: 'COMPLETED' } });
      return { key, completed: true, entrants, winners: top.length };
    });
  }

  /** Guarded manual transition — same rules as the sweep. */
  async transition(admin: User, key: string, to: string, at = new Date()) {
    const c = await this.prisma.campaign.findUnique({ where: { key } });
    if (!c) throw new NotFoundException('Campaign not found');
    if (!TRANSITIONS[c.status]?.includes(to)) {
      throw new BadRequestException(`Cannot move a ${c.status} campaign to ${to}`);
    }
    if (to === 'COMPLETED') {
      const res = await this.finalize(key, at);
      await this.audit(admin, 'campaign.transition', c.id, { from: c.status, to });
      return res;
    }
    if (to === 'ACTIVE') {
      await this.activate(c, at);
    } else {
      await this.prisma.campaign.update({ where: { id: c.id }, data: { status: to as never } });
    }
    await this.audit(admin, 'campaign.transition', c.id, { from: c.status, to });
    return { key, status: to };
  }

  // ---------------------------------------------------------------------
  // Admin CRUD
  // ---------------------------------------------------------------------

  private async assertJurisdiction(dto: { scope?: string; countryId?: string; adminAreaId?: string; localityId?: string }) {
    const scope = dto.scope ?? 'GLOBAL';
    if (scope === 'GLOBAL') {
      if (dto.countryId || dto.adminAreaId || dto.localityId) {
        throw new BadRequestException('GLOBAL campaigns carry no jurisdiction id');
      }
      return;
    }
    const checks: Record<string, { id?: string; find: (id: string) => Promise<unknown> }> = {
      COUNTRY: { id: dto.countryId, find: (id) => this.prisma.country.findUnique({ where: { id } }) },
      ADMIN_AREA: { id: dto.adminAreaId, find: (id) => this.prisma.administrativeArea.findUnique({ where: { id } }) },
      LOCALITY: { id: dto.localityId, find: (id) => this.prisma.locality.findUnique({ where: { id } }) },
    };
    const check = checks[scope];
    if (!check) throw new BadRequestException(`Unknown scope ${scope}`);
    if (!check.id || !(await check.find(check.id))) {
      throw new BadRequestException(`${scope} campaigns need a valid, existing jurisdiction id — never trust client input`);
    }
  }

  private async assertBadges(winner?: string | null, participant?: string | null) {
    for (const k of [winner, participant]) {
      if (!k) continue;
      const b = await this.prisma.badge.findUnique({ where: { key: k } });
      if (!b) throw new BadRequestException(`Unknown badge ${k}`);
      if (!b.allowMultiple) {
        throw new BadRequestException(`Badge ${k} must allowMultiple — campaigns repeat`);
      }
    }
  }

  async create(admin: User, dto: {
    key: string; type: string; name: string; description: string;
    scope?: string; countryId?: string; adminAreaId?: string; localityId?: string;
    startsAt: string; endsAt: string;
    eligibility?: Eligibility; scoring?: { types?: ContributionType[] };
    pointMultiplier?: number; rankBy?: string; winnerCount?: number;
    winnerBadgeKey?: string; participantBadgeKey?: string; visibility?: string;
  }) {
    if (!dto.key?.trim() || !dto.name?.trim() || !dto.description?.trim()) {
      throw new BadRequestException('key, name and description are required');
    }
    if (!CAMPAIGN_TYPES.has(dto.type)) throw new BadRequestException(`Unknown campaign type ${dto.type}`);
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (!(startsAt < endsAt)) throw new BadRequestException('startsAt must precede endsAt');
    if (dto.pointMultiplier !== undefined && !(dto.pointMultiplier > 0 && dto.pointMultiplier <= 10)) {
      throw new BadRequestException('pointMultiplier must be in (0, 10]');
    }
    if (dto.rankBy && !RANK_BY.has(dto.rankBy)) throw new BadRequestException(`rankBy must be one of ${[...RANK_BY].join(', ')}`);
    await this.assertJurisdiction(dto);
    await this.assertBadges(dto.winnerBadgeKey, dto.participantBadgeKey);
    const row = await this.prisma.campaign.create({
      data: {
        key: dto.key.trim(), type: dto.type as never,
        name: dto.name.trim(), description: dto.description.trim(),
        scope: (dto.scope ?? 'GLOBAL') as never,
        countryId: dto.countryId ?? null, adminAreaId: dto.adminAreaId ?? null, localityId: dto.localityId ?? null,
        startsAt, endsAt,
        eligibility: (dto.eligibility ?? null) as Prisma.InputJsonValue,
        scoring: (dto.scoring ?? null) as Prisma.InputJsonValue,
        pointMultiplier: dto.pointMultiplier ?? 1,
        rankBy: dto.rankBy ?? 'points',
        winnerCount: dto.winnerCount ?? 3,
        winnerBadgeKey: dto.winnerBadgeKey ?? null,
        participantBadgeKey: dto.participantBadgeKey ?? null,
        visibility: dto.visibility ?? 'PUBLIC',
        status: 'DRAFT',
      },
    });
    await this.audit(admin, 'campaign.create', row.id, { key: row.key });
    return row;
  }

  /** Edits are allowed while not finished; bumps version. */
  async update(admin: User, key: string, dto: Record<string, unknown>) {
    const c = await this.prisma.campaign.findUnique({ where: { key } });
    if (!c) throw new NotFoundException('Campaign not found');
    if (c.status === 'COMPLETED' || c.status === 'CANCELLED') {
      throw new BadRequestException('A finished campaign is history — it cannot be edited');
    }
    if (dto.winnerBadgeKey !== undefined || dto.participantBadgeKey !== undefined) {
      await this.assertBadges(dto.winnerBadgeKey as string | null, dto.participantBadgeKey as string | null);
    }
    const WHITELIST: Record<string, (v: unknown) => unknown> = {
      name: (v) => String(v).trim(), description: (v) => String(v).trim(),
      rankBy: (v) => v, visibility: (v) => v,
      pointMultiplier: (v) => v, winnerCount: (v) => v,
      winnerBadgeKey: (v) => v, participantBadgeKey: (v) => v,
      eligibility: (v) => v, scoring: (v) => v,
      startsAt: (v) => new Date(v as string), endsAt: (v) => new Date(v as string),
    };
    const data: Record<string, unknown> = { version: { increment: 1 } };
    for (const [k, v] of Object.entries(dto)) {
      if (WHITELIST[k] && v !== undefined) data[k] = WHITELIST[k](v);
    }
    const row = await this.prisma.campaign.update({ where: { key }, data: data as Prisma.CampaignUpdateInput });
    await this.audit(admin, 'campaign.update', row.id, { key, changes: dto as Prisma.InputJsonValue });
    return row;
  }

  /** Admin list — every status, incl. drafts and unlisted. */
  async adminList() {
    return this.prisma.campaign.findMany({
      orderBy: [{ status: 'asc' }, { startsAt: 'desc' }],
      include: {
        _count: { select: { entries: true, awards: true } },
        country: { select: { iso2: true, name: true } },
      },
      take: 100,
    });
  }

  private audit(admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'campaign', targetId, metadata },
    });
  }
}
