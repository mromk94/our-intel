import { Injectable } from '@nestjs/common';
import type { JurisdictionLevel, SheriffCommission } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { GovernanceService, type Jurisdiction } from './governance.service';

/**
 * Jurisdiction engine — the single resolution layer for "which geo node
 * owns this entity". Never trusts client input; every chain is rebuilt
 * from stored server-side rows on the existing
 * Country → AdministrativeArea → Locality → Landmark hierarchy.
 *
 * Privacy: resolvers select geo *references* only — precise coordinates
 * (incident_locations.location, PostGIS points) are never read, so a
 * sheriff's commission can never widen into raw location data.
 */

export interface JurisdictionChain {
  countryId: string | null;
  adminAreaId: string | null;
  localityId: string | null;
  landmarkId: string | null;
}

/** Which stored evidence produced the resolution — for the audit trail. */
export type ResolutionPath =
  | 'stored'            // entity carries its own geo columns
  | 'parent_report'     // comment → parent report
  | 'home_locality'     // user profile's home locality
  | 'country_fallback'  // declared country when locality is absent
  | 'landmark'          // entity pointed only at a landmark
  | 'unresolved';

export interface JurisdictionSnapshot {
  targetType: string;
  targetId: string;
  chain: JurisdictionChain;
  /** Smallest applicable node — the primary handler's jurisdiction. */
  node: Jurisdiction | null;
  resolvedVia: ResolutionPath;
  missing: ('country' | 'adminArea' | 'locality')[];
  resolvedAt: Date;
}

export interface CommissionAssignment {
  commission: SheriffCommission;
  /** 'exact' = same node as the resolved target; 'ancestor' = covers it. */
  match: 'exact' | 'ancestor';
}

const missingOf = (chain: JurisdictionChain): JurisdictionSnapshot['missing'] => {
  const m: JurisdictionSnapshot['missing'] = [];
  if (!chain.countryId) m.push('country');
  if (chain.countryId && !chain.adminAreaId) m.push('adminArea');
  if (chain.countryId && !chain.localityId) m.push('locality');
  return m;
};

@Injectable()
export class JurisdictionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly governance: GovernanceService,
  ) {}

  // ---------------------------------------------------------------
  // Entity resolution — server-side chains only
  // ---------------------------------------------------------------

  /** A report's stored geo columns — landmark folds into its locality. */
  async resolveReport(reportId: string): Promise<JurisdictionChain | null> {
    const r = await this.prisma.intelReport.findUnique({
      where: { id: reportId },
      select: { countryId: true, adminAreaId: true, localityId: true, landmarkId: true },
    });
    if (!r) return null;
    if (r.landmarkId && !r.localityId) return this.viaLandmark(r.landmarkId, r);
    return r;
  }

  /** A comment owns its parent report's jurisdiction. */
  async resolveComment(commentId: string): Promise<JurisdictionChain | null> {
    const c = await this.prisma.comment.findUnique({
      where: { id: commentId },
      select: { reportId: true },
    });
    if (!c?.reportId) return null;
    return this.resolveReport(c.reportId);
  }

  /**
   * An incident's stored geo columns. Incidents cap at ADMIN_AREA — the
   * precise pin lives in incident_locations and is never touched here.
   */
  async resolveIncident(incidentId: string): Promise<JurisdictionChain | null> {
    const i = await this.prisma.incident.findUnique({
      where: { id: incidentId },
      select: { countryId: true, adminAreaId: true },
    });
    if (!i) return null;
    return { ...i, localityId: null, landmarkId: null };
  }

  /**
   * A user's home chain — homeLocality → its admin area + country; when no
   * locality exists the declared (verified) country is the fallback.
   */
  async resolveUser(userId: string): Promise<JurisdictionChain | null> {
    const p = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: {
        countryId: true,
        homeLocality: {
          select: { id: true, adminAreaId: true, countryId: true },
        },
      },
    });
    if (!p) return null;
    if (p.homeLocality) {
      return {
        countryId: p.homeLocality.countryId ?? p.countryId,
        adminAreaId: p.homeLocality.adminAreaId,
        localityId: p.homeLocality.id,
        landmarkId: null,
      };
    }
    // Verified-country fallback — a declared country alone still grants a
    // COUNTRY-scope jurisdiction (never finer).
    if (!p.countryId) return null;
    return { countryId: p.countryId, adminAreaId: null, localityId: null, landmarkId: null };
  }

  /** Landmark → locality (else bare area) — used when only a landmark is stored. */
  private async viaLandmark(
    landmarkId: string,
    base: JurisdictionChain,
  ): Promise<JurisdictionChain> {
    const lm = await this.prisma.landmark.findUnique({
      where: { id: landmarkId },
      select: {
        locality: { select: { id: true, adminAreaId: true, countryId: true } },
        adminArea: { select: { id: true, countryId: true } },
      },
    });
    if (!lm) return base;
    return {
      countryId: lm.locality?.countryId ?? lm.adminArea?.countryId ?? base.countryId,
      adminAreaId: lm.locality?.adminAreaId ?? lm.adminArea?.id ?? base.adminAreaId,
      localityId: lm.locality?.id ?? base.localityId,
      landmarkId,
    };
  }

  /**
   * Resolve any moderation target — the dispatch layer behind case queues
   * and audit snapshots.
   */
  async resolveTarget(targetType: string, targetId: string): Promise<JurisdictionChain | null> {
    switch (targetType) {
      case 'REPORT': return this.resolveReport(targetId);
      case 'COMMENT': return this.resolveComment(targetId);
      case 'INCIDENT': return this.resolveIncident(targetId);
      case 'USER': return this.resolveUser(targetId);
      default: return null;
    }
  }

  /**
   * Audit-grade snapshot — the resolved chain + smallest applicable node +
   * how it was resolved + which links were missing.
   */
  async snapshot(targetType: string, targetId: string): Promise<JurisdictionSnapshot> {
    const raw = await this.resolveTarget(targetType, targetId);
    if (!raw) {
      return {
        targetType, targetId,
        chain: { countryId: null, adminAreaId: null, localityId: null, landmarkId: null },
        node: null, resolvedVia: 'unresolved',
        missing: ['country', 'adminArea', 'locality'], resolvedAt: new Date(),
      };
    }
    const resolvedVia: ResolutionPath =
      targetType === 'COMMENT' ? 'parent_report'
      : targetType === 'USER' ? (raw.localityId ? 'home_locality' : 'country_fallback')
      : 'stored';
    return {
      targetType, targetId,
      chain: raw,
      node: raw.countryId
        ? { countryId: raw.countryId, adminAreaId: raw.adminAreaId, localityId: raw.localityId }
        : null,
      resolvedVia,
      missing: missingOf(raw),
      resolvedAt: new Date(),
    };
  }

  // ---------------------------------------------------------------
  // Containment — delegates to the governance engine's nodeCovers
  // ---------------------------------------------------------------

  /** Does jurisdiction `node` contain `geo`? (descendant-aware) */
  contains(node: { level: JurisdictionLevel; countryId: string; adminAreaId?: string | null; localityId?: string | null }, geo: Jurisdiction) {
    return this.governance.nodeCovers(node, geo);
  }

  // ---------------------------------------------------------------
  // Commission applicability, overlap, routing
  // ---------------------------------------------------------------

  /**
   * Ancestor walk (inclusive) — bounded parentId climb. Used to decide
   * whether a wider commission's node contains a narrower geo.
   */
  async ancestorAreaIds(areaId: string): Promise<Set<string>> {
    const seen = new Set<string>([areaId]);
    let cur = areaId;
    for (let depth = 0; depth < 20; depth++) {
      const a = await this.prisma.administrativeArea.findUnique({
        where: { id: cur },
        select: { parentId: true },
      });
      if (!a?.parentId || seen.has(a.parentId)) break;
      seen.add(a.parentId);
      cur = a.parentId;
    }
    return seen;
  }

  /**
   * All ACTIVE commissions whose node covers `geo`, smallest first —
   * LOCALITY < ADMIN_AREA < COUNTRY. The first entry is the primary
   * handler; the rest are escalation jurisdictions.
   */
  async applicableCommissions(geo: JurisdictionChain & { countryId: string }): Promise<CommissionAssignment[]> {
    const candidates = await this.prisma.sheriffCommission.findMany({
      where: { countryId: geo.countryId, status: 'ACTIVE' },
    });
    const now = new Date();
    const live = candidates.filter(
      (c) => c.status === 'ACTIVE' && c.termStartAt <= now && c.termEndsAt > now,
    );

    const ancestors = geo.adminAreaId ? await this.ancestorAreaIds(geo.adminAreaId) : new Set<string>();
    const rank = (l: JurisdictionLevel) => (l === 'LOCALITY' ? 0 : l === 'ADMIN_AREA' ? 1 : 2);

    return live
      .filter((c) => {
        if (c.level === 'COUNTRY') return true;
        if (c.level === 'LOCALITY') return c.localityId === geo.localityId && geo.localityId !== null;
        // ADMIN_AREA covers its subtree — geo's area must be inside it
        return c.adminAreaId !== null && geo.adminAreaId !== null && ancestors.has(c.adminAreaId);
      })
      .map((c): CommissionAssignment => ({
        commission: c,
        match:
          (c.level === 'LOCALITY' && c.localityId === geo.localityId) ||
          (c.level === 'ADMIN_AREA' && c.adminAreaId === geo.adminAreaId) ||
          c.level === 'COUNTRY'
            ? 'exact'
            : 'ancestor',
      }))
      .sort((a, b) => rank(a.commission.level) - rank(b.commission.level));
  }

  /**
   * Overlapping assignments — ACTIVE commissions in the same country whose
   * nodes touch `node`'s subtree (or contain it). Used before minting a
   * second commission on an overlapping node and to surface co-held turf.
   */
  async overlappingCommissions(node: {
    level: JurisdictionLevel; countryId: string; adminAreaId?: string | null; localityId?: string | null;
  }): Promise<SheriffCommission[]> {
    const candidates = await this.prisma.sheriffCommission.findMany({
      where: { countryId: node.countryId, status: 'ACTIVE' },
    });
    const now = new Date();
    const live = candidates.filter(
      (c) => c.status === 'ACTIVE' && c.termStartAt <= now && c.termEndsAt > now,
    );

    const nodeAreas = node.level === 'ADMIN_AREA' && node.adminAreaId
      ? await this.governance.descendantAreaIds(node.adminAreaId)
      : new Set<string>(node.adminAreaId ? [node.adminAreaId] : []);
    const nodeAncestors = node.adminAreaId ? await this.ancestorAreaIds(node.adminAreaId) : new Set<string>();

    return live.filter((c) => {
      if (c.level === 'COUNTRY' || node.level === 'COUNTRY') return true;
      if (c.level === 'LOCALITY') {
        return node.level === 'LOCALITY'
          ? c.localityId === node.localityId
          : c.adminAreaId != null && nodeAreas.has(c.adminAreaId);
      }
      // c is ADMIN_AREA; node is ADMIN_AREA or LOCALITY
      if (c.adminAreaId == null) return false;
      if (node.level === 'LOCALITY') return nodeAncestors.has(c.adminAreaId);
      return nodeAreas.has(c.adminAreaId) || nodeAncestors.has(c.adminAreaId);
    });
  }

  /**
   * Route a moderation case — resolve its geo, then return the primary
   * (smallest-jurisdiction) commission + escalation candidates. Cross-
   * jurisdiction cases (no covering commission) come back unrouted with
   * the snapshot attached so electoral admin can see where it landed.
   */
  async routeCase(caseId: string): Promise<{
    snapshot: JurisdictionSnapshot;
    primary: SheriffCommission | null;
    escalations: SheriffCommission[];
    unrouted: boolean;
  }> {
    const kase = await this.prisma.moderationCase.findUnique({
      where: { id: caseId },
      select: { targetType: true, targetId: true },
    });
    const snapshot = kase
      ? await this.snapshot(kase.targetType, kase.targetId)
      : await this.snapshot('CASE', caseId);
    if (!snapshot.chain.countryId) {
      return { snapshot, primary: null, escalations: [], unrouted: true };
    }
    const assignments = await this.applicableCommissions(snapshot.chain as JurisdictionChain & { countryId: string });
    const [primary, ...escalations] = assignments.map((a) => a.commission);
    return { snapshot, primary: primary ?? null, escalations, unrouted: !primary };
  }
}
