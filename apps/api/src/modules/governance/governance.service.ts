import { ForbiddenException, Injectable } from '@nestjs/common';
import type { CommissionStatus, JurisdictionLevel, SheriffCommission, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  SHERIFF_REQUIRED_POLICIES,
  governancePermissionsFor,
  type GovernancePermission,
} from './governance.policy';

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

  /**
   * The complete sheriff-authority pipeline — every check a sheriff
   * operation must pass, evaluated server-side at action time:
   *   1. commission is ACTIVE and inside its term window
   *   2. the charter policies sheriff authority rests on are ACTIVE
   *   3. target is not the commissioner (no self-moderation)
   *   4. target is a plain USER (every staff tier is immune)
   *   5. target is not an accredited DIPLOMAT
   *   6. target holds no active commission (sheriffs can't try sheriffs)
   *   7. target's resolved jurisdiction sits inside the commission node
   *   8. no conflict of interest (the sheriff didn't file the case)
   * `ctx.caseId` enables the conflict-of-interest check — pass it for
   * moderation-case actions.
   */
  async assertSheriffTargetable(
    commission: SheriffCommission,
    target: SheriffTarget,
    ctx: { caseId?: string } = {},
  ): Promise<void> {
    this.assertCommissionActive(commission);
    await this.requireActivePolicies([...SHERIFF_REQUIRED_POLICIES]);
    if (target.userId === commission.userId) {
      throw new ForbiddenException('A sheriff cannot act on their own account');
    }
    if (target.role !== 'USER') {
      throw new ForbiddenException('Administrative accounts are outside sheriff jurisdiction');
    }
    if (target.residencyLevel === 'DIPLOMAT') {
      throw new ForbiddenException('Accredited diplomats are outside sheriff jurisdiction');
    }
    if ((await this.activeCommissions(target.userId)).length > 0) {
      throw new ForbiddenException('An active sheriff is outside another sheriff’s jurisdiction');
    }
    if (!target.jurisdiction || !(await this.nodeCovers(commission, target.jurisdiction))) {
      throw new ForbiddenException('Target is outside this commission’s jurisdiction');
    }
    if (ctx.caseId) await this.assertNoConflict(commission, ctx.caseId);
  }

  /**
   * Commission liveness — a row must be ACTIVE *and* inside its window at
   * call time. Callers normally arrive here via activeCommissions(); this
   * re-verifies so a stale/passed-in row can never confer authority.
   */
  assertCommissionActive(commission: Pick<SheriffCommission, 'status' | 'termStartAt' | 'termEndsAt'>): void {
    const now = new Date();
    if (commission.status !== ACTIVE) {
      throw new ForbiddenException(`Commission is ${commission.status.toLowerCase()} — no authority`);
    }
    if (commission.termStartAt > now || commission.termEndsAt <= now) {
      throw new ForbiddenException('Commission is outside its term window — no authority');
    }
  }

  /**
   * Charter-policy gate — each required provision must exist in the
   * registry and be ACTIVE. Governance authority fails closed when the
   * constitution doesn't back it.
   */
  async requireActivePolicies(keys: string[]): Promise<void> {
    if (!keys.length) return;
    const rows = await this.prisma.governancePolicy.findMany({ where: { key: { in: keys } } });
    const active = new Set(rows.filter((p) => p.status === 'ACTIVE').map((p) => p.key));
    const missing = keys.filter((k) => !active.has(k));
    if (missing.length) {
      throw new ForbiddenException(`Charter provisions not in force: ${missing.join(', ')}`);
    }
  }

  /**
   * Conflict of interest — the sheriff may not sit on a case they filed.
   * moderation_cases.reporterId is the filer; if it's the commissioner the
   * case goes to a different authority.
   */
  async assertNoConflict(commission: Pick<SheriffCommission, 'userId'>, caseId: string): Promise<void> {
    const kase = await this.prisma.moderationCase.findUnique({
      where: { id: caseId },
      select: { reporterId: true, source: true },
    });
    // A sheriff cannot judge their own grievance — but cases the sheriff
    // opened ex officio (observation/dispute) are official acts, not
    // personal reports, and carry no conflict.
    if (kase?.reporterId === commission.userId && (!kase.source || kase.source === 'REPORT')) {
      throw new ForbiddenException('Conflict of interest — the sheriff filed this case');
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

  /**
   * The universal voter floor — ACTIVE account, minimum account age, no
   * live ALL_WRITE restriction, residency inside the node. Shared by
   * elections (per-election rules tighten it further) and recall
   * petitions (the floor is the whole test — signatures are votes).
   */
  async assertVoterFloor(
    userId: string,
    node: { level: JurisdictionLevel; countryId: string; adminAreaId?: string | null; localityId?: string | null },
    minAccountAgeDays = 0,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, createdAt: true },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is not eligible to participate');
    }
    if (Date.now() - user.createdAt.getTime() < minAccountAgeDays * 864e5) {
      throw new ForbiddenException(`Accounts must be at least ${minAccountAgeDays} days old to participate`);
    }
    const restriction = await this.prisma.userRestriction.findFirst({
      where: {
        userId, kind: 'ALL_WRITE', liftedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (restriction) {
      throw new ForbiddenException('Account restrictions prevent participation');
    }
    const jurisdiction = await this.resolveUserJurisdiction(userId);
    if (!jurisdiction || !(await this.nodeCovers(node, jurisdiction))) {
      throw new ForbiddenException('Your residency is outside this jurisdiction');
    }
  }

  /** Caller's resolved governance permissions — the catalog in `governance.policy`. */
  permissionsFor(role: UserRole, activeCommissionCount = 0): Set<GovernancePermission> {
    return governancePermissionsFor(role, activeCommissionCount);
  }

  /** Caller's own commission status + governance permission resolution. */
  async mine(user: { id: string; role: UserRole }) {
    const commissions = await this.activeCommissions(user.id);
    return {
      isSheriff: commissions.length > 0,
      permissions: [...this.permissionsFor(user.role, commissions.length)],
      commissions: commissions.map((c) => ({
        id: c.id,
        level: c.level,
        countryId: c.countryId,
        adminAreaId: c.adminAreaId,
        localityId: c.localityId,
        termStartAt: c.termStartAt,
        termEndsAt: c.termEndsAt,
        electionId: c.electionId,
        status: c.status,
        isCaretaker: c.isCaretaker,
        commissionRef: c.commissionRef,
        certificationRef: c.certificationRef,
      })),
    };
  }
}
