/**
 * Civic Heritage Programme — configurable cultural recognition.
 *
 * Doctrine:
 *  - Programmes celebrate participation, local knowledge and heritage.
 *    Recognition only: nothing here grants authority, moderation reach
 *    or credibility weight.
 *  - Cultural content is opt-in per country and human-reviewed: only
 *    REVIEWED localizations are served; anything else falls back to the
 *    programme's neutral default record. Sacred symbols and traditional
 *    titles are refused at the API layer, review or not.
 *  - Missions carry a mandatory safety note — the service refuses any
 *    mission without one. Missions may never encourage trespass,
 *    dangerous investigation, confrontation or surveillance.
 *  - Community milestones count qualifying, non-duplicated ledger rows
 *    (EVALUATED, awardedPoints > 0) — never raw submission volume.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ContentReview, type User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BadgesService } from './badges.service';

type Tx = Prisma.TransactionClient;

interface MissionRequirements {
  contributionType: string;
  count: number;
  withinDays?: number;
  geoScoped?: boolean;
}

/**
 * Motif vocabulary guard — craft, landscape and pattern motifs are welcome;
 * sacred symbols, deities, ritual objects and hereditary/political titles
 * are not decoration. Conservative denylist enforced at write time even
 * before human review.
 */
const MOTIF_DENYLIST = [
  'sacred', 'deity', 'god', 'goddess', 'orisha', 'nzambi', 'priest', 'ritual',
  'shrine', 'ancestral-spirit', 'king', 'queen', 'chief', 'chieftain', 'throne',
  'crown', 'sultan', 'emir', 'imam', 'pastor', 'prophet',
];

const CATEGORY_LABEL: Record<string, string> = {
  ROOTS_COLLECTION: 'Roots Collection',
  WATCHFUL_CITY: 'Watchful City',
  BUILDERS_SEASON: "Builders' Season",
  KNOWLEDGE_KEEPERS: 'Knowledge Keepers',
  HERITAGE_MONTH: 'Heritage Month',
  PEOPLES_RECORD: "People's Record",
};

const MAX_SPOTLIGHT_AUDIENCE = 500;

@Injectable()
export class HeritageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly badges: BadgesService,
  ) {}

  // ---------------------------------------------------------------------
  // Reads — discovery surface
  // ---------------------------------------------------------------------

  /** The member's home country (drives localization choice). */
  private async homeCountryId(userId: string): Promise<string | null> {
    const p = await this.prisma.userProfile.findUnique({
      where: { userId }, select: { countryId: true },
    });
    return p?.countryId ?? null;
  }

  /**
   * Resolve the content a member sees for a programme: the REVIEWED
   * localization for their country, else the programme's neutral default.
   * Cultural content never leaks unreviewed.
   */
  private presentProgramme(
    p: Prisma.CivicProgrammeGetPayload<{ include: { localizations: true } }>,
    countryId: string | null,
  ) {
    const loc = countryId
      ? p.localizations.find((l) => l.countryId === countryId && l.reviewStatus === 'REVIEWED')
      : null;
    return {
      key: p.key,
      category: p.category,
      categoryLabel: CATEGORY_LABEL[p.category] ?? p.category,
      name: loc?.name ?? p.name,
      description: loc?.description ?? p.description,
      motif: loc?.motif ?? null,
      palette: loc?.palette ?? null,
      localized: !!loc,
      activeFrom: p.activeFrom,
      activeTo: p.activeTo,
      version: p.version,
    };
  }

  /** Programme discovery list — active programmes + member progress. */
  async list(userId: string) {
    const countryId = await this.homeCountryId(userId);
    const now = new Date();
    const programmes = await this.prisma.civicProgramme.findMany({
      where: {
        active: true,
        OR: [{ activeFrom: null }, { activeFrom: { lte: now } }],
        AND: [{ OR: [{ activeTo: null }, { activeTo: { gte: now } }] }],
      },
      include: {
        localizations: true,
        missions: { where: { active: true }, orderBy: { sortOrder: 'asc' } },
        completionBadge: { select: { key: true, name: true, artwork: true } },
      },
      orderBy: { sortOrder: 'asc' },
    });
    const completions = await this.prisma.missionCompletion.findMany({
      where: { userId, mission: { programmeId: { in: programmes.map((p) => p.id) } } },
      select: { missionId: true, completedAt: true, mission: { select: { programmeId: true } } },
    });
    const doneByProgramme = new Map<string, number>();
    for (const c of completions) {
      doneByProgramme.set(c.mission.programmeId, (doneByProgramme.get(c.mission.programmeId) ?? 0) + 1);
    }
    const heldBadges = new Set(
      (await this.prisma.badgeAward.findMany({
        where: { userId, status: 'ACTIVE', badge: { key: { startsWith: 'prog-' } } },
        select: { badge: { select: { key: true } } },
      })).map((a) => a.badge.key),
    );
    return programmes.map((p) => {
      const total = p.missions.length;
      const done = doneByProgramme.get(p.id) ?? 0;
      return {
        ...this.presentProgramme(p, countryId),
        missionsTotal: total,
        missionsDone: done,
        completed: total > 0 && done >= total,
        completionBadge: p.completionBadge
          ? { key: p.completionBadge.key, name: p.completionBadge.name, artwork: p.completionBadge.artwork,
              held: heldBadges.has(p.completionBadge.key) }
          : null,
      };
    });
  }

  /**
   * Programme detail — missions with live progress. Reading evaluates:
   * newly satisfied missions become immutable completions.
   */
  async detail(userId: string, key: string) {
    const p = await this.prisma.civicProgramme.findUnique({
      where: { key },
      include: {
        localizations: true,
        missions: { where: { active: true }, orderBy: { sortOrder: 'asc' } },
        completionBadge: { select: { key: true, name: true, artwork: true } },
        milestones: true,
      },
    });
    if (!p || !p.active) throw new NotFoundException('Programme not found');
    const countryId = await this.homeCountryId(userId);
    await this.evaluate(userId, p.id);
    const completions = await this.prisma.missionCompletion.findMany({
      where: { userId, mission: { programmeId: p.id } },
      select: { missionId: true, completedAt: true },
    });
    const doneIds = new Map(completions.map((c) => [c.missionId, c.completedAt]));
    const missions = await Promise.all(p.missions.map(async (m) => {
      const req = m.requirements as unknown as MissionRequirements;
      const count = doneIds.has(m.id)
        ? req.count
        : await this.missionProgress(userId, req, p, countryId);
      return {
        key: m.key, title: m.title, description: m.description,
        safetyNote: m.safetyNote,
        required: req.count, actual: Math.min(count, req.count),
        contributionType: req.contributionType,
        completed: doneIds.has(m.id), completedAt: doneIds.get(m.id) ?? null,
      };
    }));
    return {
      ...this.presentProgramme(p, countryId),
      missions,
      milestones: p.milestones.map((m) => this.presentMilestone(m)),
      completionBadge: p.completionBadge
        ? { key: p.completionBadge.key, name: p.completionBadge.name, artwork: p.completionBadge.artwork }
        : null,
      completed: missions.length > 0 && missions.every((m) => m.completed),
    };
  }

  /** Live count of a member's qualifying contributions for one mission. */
  private async missionProgress(
    userId: string, req: MissionRequirements, p: { activeFrom: Date | null; activeTo: Date | null }, countryId: string | null,
  ) {
    const since = req.withinDays ? new Date(Date.now() - req.withinDays * 86_400_000) : p.activeFrom;
    return this.prisma.civicContribution.count({
      where: {
        userId,
        contributionType: req.contributionType as never,
        status: 'EVALUATED',
        awardedPoints: { gt: 0 },
        ...(since ? { createdAt: { gte: since } } : {}),
        ...(p.activeTo ? { AND: [{ createdAt: { lte: p.activeTo } }] } : {}),
        ...(req.geoScoped && countryId ? { countryId } : {}),
      },
    });
  }

  /**
   * Evaluate a member against a programme's missions — on each satisfied
   * mission, append an immutable MissionCompletion (+ notification) and,
   * when every active mission is done, issue the completion badge.
   */
  async evaluate(userId: string, programmeId: string) {
    const p = await this.prisma.civicProgramme.findUnique({
      where: { id: programmeId },
      include: { missions: { where: { active: true } }, completionBadge: true },
    });
    if (!p || !p.active) return;
    const countryId = await this.homeCountryId(userId);
    const done = new Set(
      (await this.prisma.missionCompletion.findMany({
        where: { userId, missionId: { in: p.missions.map((m) => m.id) } },
        select: { missionId: true },
      })).map((c) => c.missionId),
    );
    for (const m of p.missions) {
      if (done.has(m.id)) continue;
      const req = m.requirements as unknown as MissionRequirements;
      const n = await this.missionProgress(userId, req, p, countryId);
      if (n < req.count) continue;
      const evidence = await this.prisma.civicContribution.findMany({
        where: {
          userId, contributionType: req.contributionType as never,
          status: 'EVALUATED', awardedPoints: { gt: 0 },
        },
        orderBy: { createdAt: 'desc' }, take: req.count, select: { id: true },
      });
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.missionCompletion.create({
            data: { userId, missionId: m.id, evidence: { contributionIds: evidence.map((e) => e.id) } },
          });
          await tx.outboxEvent.create({
            data: {
              aggregateType: 'REPUTATION', aggregateId: userId,
              eventType: 'heritage.mission_completed',
              payload: {
                key: `mission:${m.id}`,
                audience: 'users', userIds: [userId],
                title: `Mission complete: ${m.title}`,
                body: `${p.name} — ${m.title} done.`,
                targetType: 'USER', targetId: userId,
              },
            },
          });
        });
        done.add(m.id);
      } catch (e) {
        // P2002 — already completed concurrently; that's success.
        if (!(e && typeof e === 'object' && (e as { code?: string }).code === 'P2002')) throw e;
        done.add(m.id);
      }
    }
    // Programme complete → completion badge + celebration event.
    if (p.missions.length > 0 && p.missions.every((m) => done.has(m.id))) {
      if (p.completionBadge) {
        await this.badges.awardSystem({
          badgeKey: p.completionBadge.key,
          userId,
          reason: `Completed the ${p.name} programme`,
          issuingEvent: { type: 'programme_completed', programmeId: p.id } as Prisma.InputJsonValue,
          countryId,
        });
      }
    }
  }

  // ---------------------------------------------------------------------
  // Community milestones
  // ---------------------------------------------------------------------

  private presentMilestone(m: {
    key: string; name: string; description: string; threshold: number;
    progress: number; achievedAt: Date | null; scope: string;
  }) {
    return {
      key: m.key, name: m.name, description: m.description,
      threshold: m.threshold, progress: m.progress,
      achieved: !!m.achievedAt, achievedAt: m.achievedAt, scope: m.scope,
    };
  }

  /** Public milestone board — progress against collective goals. */
  async milestones() {
    const rows = await this.prisma.communityMilestone.findMany({
      orderBy: [{ achievedAt: 'asc' }, { threshold: 'asc' }],
    });
    return rows.map((m) => this.presentMilestone(m));
  }

  /**
   * Recompute every milestone from the ledger — qualifying rows only
   * (EVALUATED + awardedPoints > 0, type-qualified, scope-filtered).
   * Crossing the threshold marks achievedAt once and notifies contributors.
   */
  async sweepMilestones() {
    const rows = await this.prisma.communityMilestone.findMany();
    const results: { key: string; progress: number; achieved: boolean }[] = [];
    for (const m of rows) {
      const where: Prisma.CivicContributionWhereInput = {
        status: 'EVALUATED',
        awardedPoints: { gt: 0 },
        contributionType: { in: m.contributionTypes },
        ...(m.scope === 'COUNTRY' && m.countryId ? { countryId: m.countryId } : {}),
      };
      const progress = await this.prisma.civicContribution.count({ where });
      if (!m.achievedAt && progress >= m.threshold) {
        const contributors = await this.prisma.civicContribution.findMany({
          where, select: { userId: true }, distinct: ['userId'], take: MAX_SPOTLIGHT_AUDIENCE,
        });
        await this.prisma.$transaction(async (tx) => {
          await tx.communityMilestone.update({
            where: { id: m.id }, data: { progress, achievedAt: new Date() },
          });
          for (const c of contributors) {
            await tx.outboxEvent.create({
              data: {
                aggregateType: 'REPUTATION', aggregateId: c.userId,
                eventType: 'heritage.milestone_reached',
                payload: {
                  key: `milestone:${m.id}:${c.userId}`,
                  audience: 'users', userIds: [c.userId],
                  title: `Community milestone: ${m.name}`,
                  body: `The community reached “${m.name}” — your contributions count toward it.`,
                  targetType: 'USER', targetId: c.userId,
                },
              },
            });
          }
        });
        results.push({ key: m.key, progress, achieved: true });
      } else {
        await this.prisma.communityMilestone.update({ where: { id: m.id }, data: { progress } });
        results.push({ key: m.key, progress, achieved: !!m.achievedAt });
      }
    }
    return results;
  }

  // ---------------------------------------------------------------------
  // Spotlights
  // ---------------------------------------------------------------------

  /** Public spotlight wall — audited editorial recognition. */
  async spotlights(limit = 12) {
    const rows = await this.prisma.contributorSpotlight.findMany({
      orderBy: { createdAt: 'desc' }, take: Math.min(limit, 50),
      include: {
        user: { select: { handle: true, profile: { select: { displayName: true, avatarUrl: true } } } },
        programme: { select: { key: true, name: true } },
      },
    });
    return rows.map((s) => ({
      id: s.id, period: s.period, reason: s.reason,
      user: {
        handle: s.user.handle,
        displayName: s.user.profile?.displayName ?? null,
        avatarUrl: s.user.profile?.avatarUrl ?? null,
      },
      programme: s.programme ? { key: s.programme.key, name: s.programme.name } : null,
      createdAt: s.createdAt,
    }));
  }

  /** Grant a spotlight — reason required, audited, notification out. */
  async spotlight(admin: User, input: { userId: string; programmeKey?: string; period?: string; reason: string }) {
    if (!input.reason?.trim()) throw new BadRequestException('A spotlight reason is required');
    const period = input.period ?? new Date().toISOString().slice(0, 7);
    const programme = input.programmeKey
      ? await this.prisma.civicProgramme.findUnique({ where: { key: input.programmeKey } })
      : null;
    if (input.programmeKey && !programme) throw new NotFoundException('Programme not found');
    const user = await this.prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, handle: true } });
    if (!user) throw new NotFoundException('User not found');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.contributorSpotlight.create({
        data: {
          userId: input.userId, programmeId: programme?.id ?? null,
          period, reason: input.reason.trim(), grantedById: admin.id,
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'REPUTATION', aggregateId: input.userId,
          eventType: 'heritage.spotlight',
          payload: {
            key: `spotlight:${row.id}`,
            audience: 'users', userIds: [input.userId],
            title: 'Community spotlight',
            body: `You were featured as a community spotlight for ${period}: ${input.reason.trim()}`,
            targetType: 'USER', targetId: input.userId,
          },
        },
      });
      await this.auditIn(tx, admin, 'heritage.spotlight_grant', row.id, {
        userId: input.userId, programmeId: programme?.id ?? null, period, reason: input.reason,
      });
      return row;
    });
  }

  // ---------------------------------------------------------------------
  // Admin CRUD — audited configuration
  // ---------------------------------------------------------------------

  private assertMotifSafe(motif: string | null | undefined) {
    if (!motif) return;
    const low = motif.toLowerCase();
    if (MOTIF_DENYLIST.some((b) => low.includes(b))) {
      throw new BadRequestException(
        'Motif rejected — sacred symbols, deities, ritual objects and traditional or political titles are not allowed as decoration. Use a craft, landscape or pattern motif instead.',
      );
    }
  }

  async createProgramme(admin: User, dto: {
    key: string; category: string; name: string; description: string;
    completionBadgeKey?: string; activeFrom?: string; activeTo?: string; sortOrder?: number;
  }) {
    if (!dto.key?.trim() || !dto.name?.trim() || !dto.description?.trim()) {
      throw new BadRequestException('key, name and description are required');
    }
    if (!CATEGORY_LABEL[dto.category]) throw new BadRequestException(`Unknown category — use one of ${Object.keys(CATEGORY_LABEL).join(', ')}`);
    const badge = dto.completionBadgeKey
      ? await this.prisma.badge.findUnique({ where: { key: dto.completionBadgeKey } })
      : null;
    const row = await this.prisma.civicProgramme.create({
      data: {
        key: dto.key.trim(), category: dto.category as never,
        name: dto.name.trim(), description: dto.description.trim(),
        completionBadgeId: badge?.id ?? null,
        activeFrom: dto.activeFrom ? new Date(dto.activeFrom) : null,
        activeTo: dto.activeTo ? new Date(dto.activeTo) : null,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit(admin, 'heritage.programme_create', row.id, { key: row.key });
    return row;
  }

  async updateProgramme(admin: User, key: string, dto: {
    name?: string; description?: string; active?: boolean; sortOrder?: number;
    completionBadgeKey?: string | null; activeFrom?: string | null; activeTo?: string | null;
  }) {
    const p = await this.prisma.civicProgramme.findUnique({ where: { key } });
    if (!p) throw new NotFoundException('Programme not found');
    const badge = dto.completionBadgeKey
      ? await this.prisma.badge.findUnique({ where: { key: dto.completionBadgeKey } })
      : undefined;
    const row = await this.prisma.civicProgramme.update({
      where: { key },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.completionBadgeKey !== undefined ? { completionBadgeId: badge?.id ?? null } : {}),
        ...(dto.activeFrom !== undefined ? { activeFrom: dto.activeFrom ? new Date(dto.activeFrom) : null } : {}),
        ...(dto.activeTo !== undefined ? { activeTo: dto.activeTo ? new Date(dto.activeTo) : null } : {}),
        version: { increment: 1 },
      },
    });
    await this.audit(admin, 'heritage.programme_update', row.id, { key, changes: dto });
    return row;
  }

  /** Upsert cultural content — saved as DRAFT; only REVIEWED content is served. */
  async upsertLocalization(admin: User, programmeKey: string, dto: {
    countryCode?: string | null; name: string; description: string;
    motif?: string | null; palette?: unknown;
  }) {
    this.assertMotifSafe(dto.motif);
    if (!dto.name?.trim() || !dto.description?.trim()) {
      throw new BadRequestException('name and description are required');
    }
    const p = await this.prisma.civicProgramme.findUnique({ where: { key: programmeKey } });
    if (!p) throw new NotFoundException('Programme not found');
    const country = dto.countryCode
      ? await this.prisma.country.findUnique({ where: { iso2: dto.countryCode.toUpperCase() } })
      : null;
    if (dto.countryCode && !country) throw new NotFoundException(`Unknown country ${dto.countryCode}`);
    const existing = await this.prisma.programmeLocalization.findFirst({
      where: { programmeId: p.id, countryId: country?.id ?? null },
    });
    const data = {
      name: dto.name.trim(), description: dto.description.trim(),
      motif: dto.motif ?? null,
      palette: (dto.palette ?? null) as Prisma.InputJsonValue,
      // Any content edit resets review — cultural content must be re-approved.
      reviewStatus: 'DRAFT' as ContentReview, reviewedById: null, reviewedAt: null, reviewNote: null,
    };
    const row = existing
      ? await this.prisma.programmeLocalization.update({ where: { id: existing.id }, data })
      : await this.prisma.programmeLocalization.create({
          data: { ...data, programmeId: p.id, countryId: country?.id ?? null },
        });
    await this.audit(admin, 'heritage.localization_upsert', row.id, {
      programmeKey, countryId: country?.id ?? null,
    });
    return row;
  }

  /** Review a localization — REVIEWED serves it; REJECTED hides it. Audited. */
  async reviewLocalization(admin: User, id: string, dto: { status: 'REVIEWED' | 'REJECTED'; note?: string }) {
    if (!['REVIEWED', 'REJECTED'].includes(dto.status)) {
      throw new BadRequestException('status must be REVIEWED or REJECTED');
    }
    const loc = await this.prisma.programmeLocalization.findUnique({ where: { id } });
    if (!loc) throw new NotFoundException('Localization not found');
    if (dto.status === 'REJECTED' && !dto.note?.trim()) {
      throw new BadRequestException('A rejection note is required — rejected content must be explainable');
    }
    this.assertMotifSafe(loc.motif);
    const row = await this.prisma.programmeLocalization.update({
      where: { id },
      data: {
        reviewStatus: dto.status, reviewedById: admin.id,
        reviewedAt: new Date(), reviewNote: dto.note?.trim() ?? null,
      },
    });
    await this.audit(admin, `heritage.localization_${dto.status.toLowerCase()}`, id, {
      status: dto.status, note: dto.note ?? null,
    });
    return row;
  }

  /** Create a mission — the safety note is mandatory, by contract. */
  async createMission(admin: User, programmeKey: string, dto: {
    key: string; title: string; description: string; safetyNote: string;
    requirements: MissionRequirements; sortOrder?: number;
  }) {
    if (!dto.safetyNote?.trim()) {
      throw new BadRequestException(
        'A safety note is required — missions must state that they never encourage trespass, danger, confrontation or surveillance',
      );
    }
    if (!dto.requirements?.contributionType || !(dto.requirements.count > 0)) {
      throw new BadRequestException('requirements need {contributionType, count>0}');
    }
    const p = await this.prisma.civicProgramme.findUnique({ where: { key: programmeKey } });
    if (!p) throw new NotFoundException('Programme not found');
    const row = await this.prisma.programmeMission.create({
      data: {
        programmeId: p.id, key: dto.key.trim(),
        title: dto.title.trim(), description: dto.description.trim(),
        safetyNote: dto.safetyNote.trim(),
        requirements: dto.requirements as unknown as Prisma.InputJsonValue,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit(admin, 'heritage.mission_create', row.id, { programmeKey, key: row.key });
    return row;
  }

  async updateMission(admin: User, id: string, dto: {
    title?: string; description?: string; safetyNote?: string;
    requirements?: MissionRequirements; active?: boolean; sortOrder?: number;
  }) {
    const m = await this.prisma.programmeMission.findUnique({ where: { id } });
    if (!m) throw new NotFoundException('Mission not found');
    if (dto.safetyNote !== undefined && !dto.safetyNote.trim()) {
      throw new BadRequestException('A safety note cannot be emptied');
    }
    const row = await this.prisma.programmeMission.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.safetyNote !== undefined ? { safetyNote: dto.safetyNote.trim() } : {}),
        ...(dto.requirements !== undefined ? { requirements: dto.requirements as unknown as Prisma.InputJsonValue } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    await this.audit(admin, 'heritage.mission_update', id, { changes: dto as unknown as Prisma.InputJsonValue });
    return row;
  }

  async upsertMilestone(admin: User, dto: {
    key: string; name?: string; description?: string; programmeKey?: string | null;
    scope?: string; countryCode?: string | null; contributionTypes?: string[]; threshold?: number;
  }) {
    const existing = await this.prisma.communityMilestone.findUnique({ where: { key: dto.key } });
    const programme = dto.programmeKey
      ? await this.prisma.civicProgramme.findUnique({ where: { key: dto.programmeKey } })
      : null;
    const country = dto.countryCode
      ? await this.prisma.country.findUnique({ where: { iso2: dto.countryCode.toUpperCase() } })
      : null;
    if (!existing && (!dto.name?.trim() || !dto.threshold || !(dto.contributionTypes?.length))) {
      throw new BadRequestException('name, threshold and contributionTypes are required for a new milestone');
    }
    const row = existing
      ? await this.prisma.communityMilestone.update({
          where: { key: dto.key },
          data: {
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.description !== undefined ? { description: dto.description } : {}),
            ...(dto.threshold !== undefined ? { threshold: dto.threshold } : {}),
            ...(dto.contributionTypes !== undefined ? { contributionTypes: dto.contributionTypes as never } : {}),
            ...(dto.programmeKey !== undefined ? { programmeId: programme?.id ?? null } : {}),
            ...(dto.scope !== undefined ? { scope: dto.scope as never } : {}),
            ...(dto.countryCode !== undefined ? { countryId: country?.id ?? null } : {}),
          },
        })
      : await this.prisma.communityMilestone.create({
          data: {
            key: dto.key, name: dto.name!.trim(), description: dto.description ?? '',
            threshold: dto.threshold!, contributionTypes: dto.contributionTypes as never,
            programmeId: programme?.id ?? null,
            scope: (dto.scope ?? 'GLOBAL') as never,
            countryId: country?.id ?? null,
          },
        });
    await this.audit(admin, 'heritage.milestone_upsert', row.id, { key: dto.key });
    return row;
  }

  /** Admin view — programmes incl. inactive, with localization review states. */
  async adminList() {
    return this.prisma.civicProgramme.findMany({
      orderBy: { sortOrder: 'asc' },
      include: {
        localizations: {
          include: { country: { select: { iso2: true, name: true } }, reviewedBy: { select: { handle: true } } },
        },
        missions: { orderBy: { sortOrder: 'asc' } },
        milestones: true,
        completionBadge: { select: { key: true, name: true } },
      },
    });
  }

  private audit(admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'heritage', targetId, metadata },
    });
  }

  private auditIn(tx: Tx, admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return tx.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'heritage', targetId, metadata },
    });
  }
}

