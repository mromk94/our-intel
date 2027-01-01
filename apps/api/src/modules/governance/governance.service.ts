import { ForbiddenException, Injectable } from '@nestjs/common';
import type { CommissionStatus, JurisdictionLevel, SheriffCommission, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Resolved geographic chain a sheriff action is judged against.
 * Built server-side from the target's real rows — never client input.
 */
export interface Jurisdiction {
  countryId: string;
  adminAreaId: string | null;
  localityId: string | null;
}

/** The account under judgement — role + residency decide immunity. */
export interface SheriffTarget {
  userId: string;
  role: UserRole;
  /** user_profiles.residency_level — DIPLOMAT is sheriff-immune. */
  residencyLevel: string | null;
  jurisdiction: Jurisdiction | null;
}

const ACTIVE: CommissionStatus = 'ACTIVE';

@Injectable()
export class GovernanceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A commission grants authority only while ACTIVE inside its term window.
   * Suspended/revoked/expired/resigned rows are history, not power.
   */
  activeCommissions(userId: string): Promise<SheriffCommission[]> {
    const now = new Date();
    return this.prisma.sheriffCommission.findMany({
      where: {
        userId,
        status: ACTIVE,
        termStartAt: { lte: now },
        termEndsAt: { gt: now },
      },
      orderBy: { termStartAt: 'desc' },
    });
  }

  /**
   * Jurisdiction containment — a commission only covers geo inside its own
   * node. COUNTRY spans the whole country; ADMIN_AREA one region;
   * LOCALITY one locality. A wider commission node never claims a narrower
   * neighbour; a narrower one never reaches upward or sideways.
   */
  commissionCovers(
    commission: Pick<SheriffCommission, 'level' | 'countryId' | 'adminAreaId' | 'localityId'>,
    geo: Jurisdiction,
  ): boolean {
    if (geo.countryId !== commission.countryId) return false;
    switch (commission.level satisfies JurisdictionLevel) {
      case 'COUNTRY':
        return true;
      case 'ADMIN_AREA':
        return geo.adminAreaId !== null && geo.adminAreaId === commission.adminAreaId;
      case 'LOCALITY':
        return geo.localityId !== null && geo.localityId === commission.localityId;
    }
  }

  /**
   * All admin areas inside `rootAreaId`'s subtree (inclusive) — bounded
   * BFS over the parentId chain, no postgis needed.
   */
  async descendantAreaIds(rootAreaId: string): Promise<Set<string>> {
    const seen = new Set<string>([rootAreaId]);
    let frontier = [rootAreaId];
    while (frontier.length && seen.size < 500) {
      const children = await this.prisma.administrativeArea.findMany({
        where: { parentId: { in: frontier } },
        select: { id: true },
      });
      frontier = children.map((c) => c.id).filter((id) => !seen.has(id));
      frontier.forEach((id) => seen.add(id));
    }
    return seen;
  }

  /**
   * Deep containment — like commissionCovers but ADMIN_AREA nodes also
   * cover descendant areas (and their localities) per the jurisdiction
   * model. Elections and the sheriff path use this variant.
   */
  async nodeCovers(
    node: { level: JurisdictionLevel; countryId: string; adminAreaId?: string | null; localityId?: string | null },
    geo: Jurisdiction,
  ): Promise<boolean> {
    if (geo.countryId !== node.countryId) return false;
    if (node.level === 'COUNTRY') return true;
    if (node.level === 'LOCALITY') {
      return geo.localityId !== null && geo.localityId === node.localityId;
    }
    if (!node.adminAreaId) return false;
    // Target resolves to an area id: its own area, or its locality's area.
    if (geo.adminAreaId === null) return false;
    const areas = geo.adminAreaId === node.adminAreaId
      ? new Set([node.adminAreaId])
      : await this.descendantAreaIds(node.adminAreaId);
    return areas.has(geo.adminAreaId);
  }

  /** Async target guard — nodeCovers containment on top of the invariants. */
  async assertSheriffTargetDeep(commission: SheriffCommission, target: SheriffTarget): Promise<void> {
    if (target.userId === commission.userId) {
      throw new ForbiddenException('A sheriff cannot act on their own account');
    }
    if (target.role !== 'USER') {
      throw new ForbiddenException('Administrative accounts are outside sheriff jurisdiction');
    }
    if (target.residencyLevel === 'DIPLOMAT') {
      throw new ForbiddenException('Accredited diplomats are outside sheriff jurisdiction');
    }
    if (!target.jurisdiction || !(await this.nodeCovers(commission, target.jurisdiction))) {
      throw new ForbiddenException('Target is outside this commission’s jurisdiction');
    }
  }

  /**
   * The authority boundary, evaluated at action time — every sheriff write
   * must pass this. Invariants:
   *   1. target is not the commissioner (no self-moderation)
   *   2. target is a plain USER (staff of any tier are immune)
   *   3. target is not an accredited DIPLOMAT
   *   4. target's resolved jurisdiction sits inside the commission's node
   */
  assertSheriffTarget(commission: SheriffCommission, target: SheriffTarget): void {
    if (target.userId === commission.userId) {
      throw new ForbiddenException('A sheriff cannot act on their own account');
    }
    if (target.role !== 'USER') {
      throw new ForbiddenException('Administrative accounts are outside sheriff jurisdiction');
    }
    if (target.residencyLevel === 'DIPLOMAT') {
      throw new ForbiddenException('Accredited diplomats are outside sheriff jurisdiction');
    }
    if (!target.jurisdiction || !this.commissionCovers(commission, target.jurisdiction)) {
      throw new ForbiddenException('Target is outside this commission’s jurisdiction');
    }
  }

  /** Resolve a target user's geographic chain from their profile — server-side. */
  async resolveUserJurisdiction(userId: string): Promise<Jurisdiction | null> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: {
        countryId: true,
        homeLocality: { select: { id: true, adminAreaId: true } },
      },
    });
    if (!profile?.countryId) return null;
    return {
      countryId: profile.countryId,
      adminAreaId: profile.homeLocality?.adminAreaId ?? null,
      localityId: profile.homeLocality?.id ?? null,
    };
  }

  /**
   * Resolve a target's chain from a moderation case's subject. Reports carry
   * their own geo columns; users resolve through their profile.
   */
  async resolveCaseJurisdiction(caseId: string): Promise<Jurisdiction | null> {
    const kase = await this.prisma.moderationCase.findUnique({
      where: { id: caseId },
      select: { targetType: true, targetId: true },
    });
    if (!kase) return null;
    if (kase.targetType === 'REPORT') {
      const report = await this.prisma.intelReport.findUnique({
        where: { id: kase.targetId },
        select: { countryId: true, adminAreaId: true, localityId: true },
      });
      if (!report?.countryId) return null;
      return { countryId: report.countryId, adminAreaId: report.adminAreaId, localityId: report.localityId };
    }
    if (kase.targetType === 'USER') {
      return this.resolveUserJurisdiction(kase.targetId);
    }
    return null;
  }

  /** Caller's own commission status — the only read this foundation exposes. */
  async mine(userId: string) {
    const commissions = await this.activeCommissions(userId);
    return {
      isSheriff: commissions.length > 0,
      commissions: commissions.map((c) => ({
        id: c.id,
        level: c.level,
        countryId: c.countryId,
        adminAreaId: c.adminAreaId,
        localityId: c.localityId,
        termStartAt: c.termStartAt,
        termEndsAt: c.termEndsAt,
        electionId: c.electionId,
      })),
    };
  }
}
