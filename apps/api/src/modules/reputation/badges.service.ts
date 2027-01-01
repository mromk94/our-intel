/**
 * Achievement badge engine — earned distinctions + historical recognition.
 *
 * Doctrine:
 *  - Awards are immutable history: transitions only move status
 *    (ACTIVE → HISTORICAL | EXPIRED | REVOKED). A former holder's record
 *    and dates are never overwritten — title badges supersede to
 *    HISTORICAL, which is exactly "current + former holders".
 *  - Users cannot award badges to themselves; manual grants are an
 *    audited administrative act (reason required, self-award blocked).
 *  - Criteria edits bump the badge version; awards stamp the version
 *    they earned under — no silent rewrites.
 *  - Revocation reasons are private: never serialized on public holder
 *    lists; owners see their own, admins see all via audit.
 *  - Badges confer NO authority.
 */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type Badge,
  type BadgeAward,
  type User,
} from '@prisma/client';
import {
  buildStanding,
  checkStanding,
  type StandingCriteria,
} from '../../common/standing';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

type AwardWithBadge = BadgeAward & { badge: Badge };

/** Public-safe status set — REVOKED shows only when the badge opts in. */
const PUBLIC_STATUSES = ['ACTIVE', 'HISTORICAL', 'EXPIRED'] as const;

@Injectable()
export class BadgesService {
  constructor(private readonly prisma: PrismaService) {}

  /** The published catalogue — presentation metadata included. */
  catalogue(activeOnly = true) {
    return this.prisma.badge.findMany({
      where: activeOnly ? { active: true, publicVisible: true } : undefined,
      orderBy: [{ category: 'asc' }, { key: 'asc' }],
    });
  }

  /**
   * Evaluate a user against every criteria-bearing badge. Badges with no
   * criteria (titles, special recognition) never evaluate — they are
   * awarded through the audited manual path only.
   */
  async evaluate(userId: string, tx: Tx | PrismaService = this.prisma) {
    const [standing, badges, userCountries] = await Promise.all([
      buildStanding(userId, tx),
      tx.badge.findMany({ where: { active: true } }),
      tx.civicContribution.findMany({
        where: { userId, status: 'EVALUATED', countryId: { not: null } },
        select: { countryId: true },
        distinct: ['countryId'],
      }),
    ]);
    const now = new Date();
    const countries = new Set(userCountries.map((c) => c.countryId));

    const results = badges.map((badge) => {
      const windowed =
        (badge.activeFrom && badge.activeFrom > now) ||
        (badge.activeTo && badge.activeTo < now);
      const outOfJurisdiction = !!badge.countryId && !countries.has(badge.countryId);
      const checks = badge.criteria
        ? checkStanding(standing, badge.criteria as StandingCriteria)
        : [];
      const eligible =
        !windowed &&
        !outOfJurisdiction &&
        checks.length > 0 &&
        checks.every((c) => c.met);
      return {
        badge,
        checks,
        eligible,
        blocked: windowed ? 'outside_window' : outOfJurisdiction ? 'jurisdiction' : null,
      };
    });
    return {
      eligible: results.filter((r) => r.eligible).map((r) => r.badge),
      breakdown: results.map((r) => ({
        badgeKey: r.badge.key,
        version: r.badge.version,
        eligible: r.eligible,
        blocked: r.blocked,
        checks: r.checks,
      })),
    };
  }

  /**
   * Evaluate + award inside a transaction — the read-time engine path.
   * Title badges supersede the previous ACTIVE holder to HISTORICAL.
   */
  async awardIfEligible(userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { eligible } = await this.evaluate(userId, tx);
      const awarded: AwardWithBadge[] = [];
      for (const badge of eligible) {
        const existing = await tx.badgeAward.count({
          where: { userId, badgeId: badge.id, status: { in: ['ACTIVE', 'HISTORICAL'] } },
        });
        if (existing > 0 && !badge.allowMultiple) continue;
        awarded.push(
          await this.issue(tx, {
            badge,
            userId,
            reason: `Earned ${badge.name}`,
            evidence: { via: 'criteria', version: badge.version },
            issuingEvent: { type: 'evaluation' },
          }),
        );
      }
      return { awarded, count: awarded.length };
    });
  }

  /**
   * Core issuance — shared by engine and manual grants. Enforces title
   * uniqueness (prior holder → HISTORICAL, never overwritten) and
   * time-limited windows.
   */
  private async issue(
    tx: Tx,
    input: {
      badge: Badge;
      userId: string;
      reason: string;
      evidence?: Prisma.InputJsonValue;
      countryId?: string | null;
      issuingEvent?: Prisma.InputJsonValue;
      issuedById?: string | null;
    },
  ) {
    const now = new Date();
    if (input.badge.uniqueTitle) {
      await tx.badgeAward.updateMany({
        where: { badgeId: input.badge.id, status: 'ACTIVE' },
        data: { status: 'HISTORICAL', endedAt: now },
      });
    }
    const award = await tx.badgeAward.create({
      data: {
        userId: input.userId,
        badgeId: input.badge.id,
        status: 'ACTIVE',
        badgeVersion: input.badge.version,
        reason: input.reason,
        evidence: input.evidence,
        countryId: input.countryId ?? input.badge.countryId ?? null,
        issuingEvent: input.issuingEvent,
        issuedById: input.issuedById ?? null,
        expiresAt: input.badge.expiresAfterDays
          ? new Date(now.getTime() + input.badge.expiresAfterDays * 86_400_000)
          : null,
      },
      include: { badge: true },
    });
    await tx.outboxEvent.create({
      data: {
        aggregateType: 'REPUTATION',
        aggregateId: input.userId,
        eventType: 'reputation.badge_awarded',
        payload: {
          key: `badge:${award.id}`,
          audience: 'users',
          userIds: [input.userId],
          title: `Badge earned: ${input.badge.name}`,
          body: input.badge.description ?? input.reason,
          targetType: 'USER',
          targetId: input.userId,
        },
      },
    });
    return award;
  }

  /**
   * Engine-issued award — for subsystems (heritage programmes) that earned
   * a badge through an objective recorded event, not a manual grant.
   * Idempotent per (user, badge) unless the badge allows repeats.
   */
  async awardSystem(
    input: { badgeKey: string; userId: string; reason: string; issuingEvent?: Prisma.InputJsonValue; countryId?: string | null },
    tx?: Tx,
  ) {
    const run = async (t: Tx) => {
      const badge = await t.badge.findUnique({ where: { key: input.badgeKey } });
      if (!badge || !badge.active) return null;
      if (!badge.allowMultiple) {
        const held = await t.badgeAward.count({
          where: { userId: input.userId, badgeId: badge.id, status: 'ACTIVE' },
        });
        if (held > 0) return null;
      }
      return this.issue(t, {
        badge,
        userId: input.userId,
        reason: input.reason,
        countryId: input.countryId ?? null,
        issuingEvent: input.issuingEvent ?? ({ type: 'system' } as Prisma.InputJsonValue),
      });
    };
    return tx ? run(tx) : this.prisma.$transaction((t) => run(t as Tx));
  }

  /**
   * Manual grant — the audited special-recognition path. A reason is
   * required (fabricated history is the failure mode this guards) and
   * nobody may award a badge to themselves.
   */
  async grant(
    admin: User,
    input: { badgeKey: string; userId: string; reason: string; countryId?: string },
  ) {
    if (!input.reason?.trim()) {
      throw new BadRequestException('An award reason is required');
    }
    if (admin.id === input.userId) {
      throw new ForbiddenException('You cannot award a badge to yourself');
    }
    const badge = await this.prisma.badge.findUnique({ where: { key: input.badgeKey } });
    if (!badge || !badge.active) throw new NotFoundException('Badge not found or inactive');
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.badgeAward.count({
        where: { userId: input.userId, badgeId: badge.id, status: 'ACTIVE' },
      });
      if (existing > 0 && !badge.allowMultiple) {
        throw new BadRequestException('The user already holds this badge');
      }
      const award = await this.issue(tx, {
        badge,
        userId: input.userId,
        reason: input.reason.trim(),
        countryId: input.countryId,
        evidence: { via: 'manual', version: badge.version } as Prisma.InputJsonValue,
        issuingEvent: { type: 'admin_grant', actorId: admin.id } as Prisma.InputJsonValue,
        issuedById: admin.id,
      });
      await this.auditIn(tx, admin, 'reputation.badge_grant', badge.id, {
        awardId: award.id, userId: input.userId, badgeKey: badge.key, reason: input.reason,
      });
      return award;
    });
  }

  /**
   * Documented revocation — ACTIVE/HISTORICAL → REVOKED. The reason is
   * stored privately on the award + audit; it never leaves on public DTOs.
   */
  async revoke(admin: User, awardId: string, reason: string) {
    if (!reason?.trim()) {
      throw new BadRequestException('A revocation reason is required');
    }
    return this.prisma.$transaction(async (tx) => {
      const award = await tx.badgeAward.findUnique({
        where: { id: awardId },
        include: { badge: true },
      });
      if (!award) throw new NotFoundException('Award not found');
      if (award.status === 'REVOKED') {
        throw new BadRequestException('Award is already revoked');
      }
      const updated = await tx.badgeAward.update({
        where: { id: awardId },
        data: {
          status: 'REVOKED',
          endedAt: new Date(),
          revokedById: admin.id,
          revokeReason: reason.trim(),
        },
      });
      await this.auditIn(tx, admin, 'reputation.badge_revoke', award.badgeId, {
        awardId, userId: award.userId, badgeKey: award.badge.key, reason,
      });
      return updated;
    });
  }

  /** Expiry sweep — ACTIVE awards past expiresAt → EXPIRED. */
  async expireSweep(now = new Date()) {
    const res = await this.prisma.badgeAward.updateMany({
      where: { status: 'ACTIVE', expiresAt: { lte: now } },
      data: { status: 'EXPIRED', endedAt: now },
    });
    return { expired: res.count };
  }

  /** A user's own award shelf — all statuses, own view sees own reasons. */
  async mine(userId: string) {
    const awards = await this.prisma.badgeAward.findMany({
      where: { userId },
      include: { badge: true },
      orderBy: { issuedAt: 'desc' },
    });
    return awards.map((a) => this.present(a, { forOwner: true }));
  }

  /**
   * Current + former holders of a badge — the public recognition wall.
   * Former holders keep their dates visible; revoked awards show only
   * when the badge definition opts into public disclosure, and never
   * expose the reason.
   */
  async holders(badgeKey: string) {
    const badge = await this.prisma.badge.findUnique({ where: { key: badgeKey } });
    if (!badge) throw new NotFoundException('Badge not found');
    const statuses: string[] = badge.revealRevoked
      ? [...PUBLIC_STATUSES, 'REVOKED']
      : [...PUBLIC_STATUSES];
    const awards = await this.prisma.badgeAward.findMany({
      where: { badgeId: badge.id, status: { in: statuses as never } },
      include: {
        badge: true,
        user: { select: { id: true, handle: true } },
      },
      orderBy: { issuedAt: 'desc' },
    });
    return {
      badge: this.presentBadge(badge),
      holders: awards.map((a) => ({
        ...this.present(a),
        holder: { id: a.user.id, handle: a.user.handle },
      })),
    };
  }

  /** Admin award history — full rows incl. private fields, all statuses. */
  awardHistory(badgeKey?: string) {
    return this.prisma.badgeAward.findMany({
      where: badgeKey ? { badge: { key: badgeKey } } : undefined,
      include: {
        badge: { select: { key: true, name: true, category: true } },
        user: { select: { id: true, handle: true } },
        issuedBy: { select: { id: true, handle: true } },
      },
      orderBy: { issuedAt: 'desc' },
      take: 200,
    });
  }

  // ---- administration ------------------------------------------------------

  async createBadge(admin: User, input: {
    key: string; name: string; description?: string; category: string;
    artwork?: Prisma.InputJsonValue; criteria?: StandingCriteria;
    issuingAuthority?: string; countryId?: string; uniqueTitle?: boolean;
    allowMultiple?: boolean; expiresAfterDays?: number;
    activeFrom?: string; activeTo?: string;
    publicVisible?: boolean; revealRevoked?: boolean;
  }) {
    if (!input.key?.trim() || !input.name?.trim() || !input.category) {
      throw new BadRequestException('key, name and category are required');
    }
    const row = await this.prisma.badge.create({
      data: {
        key: input.key.trim(),
        name: input.name.trim(),
        description: input.description,
        category: input.category as Badge['category'],
        artwork: input.artwork,
        criteria: input.criteria as Prisma.InputJsonValue | undefined,
        issuingAuthority: input.issuingAuthority ?? 'system',
        countryId: input.countryId,
        uniqueTitle: input.uniqueTitle ?? false,
        allowMultiple: input.allowMultiple ?? false,
        expiresAfterDays: input.expiresAfterDays,
        activeFrom: input.activeFrom ? new Date(input.activeFrom) : undefined,
        activeTo: input.activeTo ? new Date(input.activeTo) : undefined,
        publicVisible: input.publicVisible ?? true,
        revealRevoked: input.revealRevoked ?? false,
        updatedById: admin.id,
      },
    });
    await this.audit(admin, 'reputation.badge_create', row.id, { key: row.key });
    return row;
  }

  /** Edit eligibility/presentation — criteria changes bump the version. */
  async updateBadge(admin: User, key: string, patch: {
    name?: string; description?: string; category?: string;
    artwork?: Prisma.InputJsonValue; criteria?: StandingCriteria;
    issuingAuthority?: string; countryId?: string | null;
    uniqueTitle?: boolean; allowMultiple?: boolean;
    expiresAfterDays?: number | null; activeFrom?: string | null;
    activeTo?: string | null; publicVisible?: boolean;
    revealRevoked?: boolean; active?: boolean;
  }) {
    const badge = await this.prisma.badge.findUnique({ where: { key } });
    if (!badge) throw new NotFoundException('Badge not found');
    const criteriaChanged = patch.criteria !== undefined;
    const row = await this.prisma.badge.update({
      where: { key },
      data: {
        name: patch.name,
        description: patch.description,
        category: patch.category as Badge['category'] | undefined,
        artwork: patch.artwork,
        criteria: patch.criteria !== undefined ? (patch.criteria as Prisma.InputJsonValue) : undefined,
        issuingAuthority: patch.issuingAuthority,
        countryId: patch.countryId === undefined ? undefined : patch.countryId,
        uniqueTitle: patch.uniqueTitle,
        allowMultiple: patch.allowMultiple,
        expiresAfterDays: patch.expiresAfterDays === undefined ? undefined : patch.expiresAfterDays,
        activeFrom: patch.activeFrom === undefined ? undefined : patch.activeFrom ? new Date(patch.activeFrom) : null,
        activeTo: patch.activeTo === undefined ? undefined : patch.activeTo ? new Date(patch.activeTo) : null,
        publicVisible: patch.publicVisible,
        revealRevoked: patch.revealRevoked,
        active: patch.active,
        version: criteriaChanged ? { increment: 1 } : undefined,
        updatedById: admin.id,
      },
    });
    await this.audit(admin, 'reputation.badge_update', row.id, {
      key, criteriaChanged, version: row.version,
    });
    return row;
  }

  /** Preview a user's qualification against a badge. */
  async preview(userId: string, badgeKey: string) {
    const badge = await this.prisma.badge.findUnique({ where: { key: badgeKey } });
    if (!badge) throw new NotFoundException('Badge not found');
    const { breakdown } = await this.evaluate(userId);
    const b = breakdown.find((x) => x.badgeKey === badgeKey);
    return { badge: { key: badge.key, name: badge.name, version: badge.version }, userId, ...b };
  }

  // ---- presentation ---------------------------------------------------------

  /** Definition DTO — the catalogue entry clients render. */
  private presentBadge(badge: Badge) {
    return {
      key: badge.key,
      name: badge.name,
      description: badge.description,
      category: badge.category,
      artwork: badge.artwork,
      issuingAuthority: badge.issuingAuthority,
      uniqueTitle: badge.uniqueTitle,
      publicVisible: badge.publicVisible,
      version: badge.version,
    };
  }

  /**
   * Award DTO — picks the artwork variant for the award's status and
   * exposes period dates (issued → ended). Private fields stay off.
   */
  private present(award: AwardWithBadge, opts: { forOwner?: boolean } = {}) {
    const artwork = (award.badge.artwork ?? {}) as Record<string, string>;
    const variant =
      artwork[award.status.toLowerCase()] ?? artwork['active'] ?? null;
    return {
      id: award.id,
      badge: this.presentBadge(award.badge),
      artwork: variant,
      status: award.status,
      reason: award.reason,
      jurisdiction: award.countryId,
      issuedAt: award.issuedAt,
      expiresAt: award.expiresAt,
      period: { start: award.issuedAt, end: award.endedAt },
      // Owners understand their own revocation; the public never sees why.
      revokeReason: opts.forOwner ? award.revokeReason : undefined,
    };
  }

  private audit(admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'badge', targetId, metadata },
    });
  }

  private auditIn(tx: Tx, admin: User, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    return tx.auditLog.create({
      data: { actorId: admin.id, action, targetType: 'badge', targetId, metadata },
    });
  }
}
