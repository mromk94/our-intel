import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CollectionKind,
  CollectionMemberRole,
  GeoTargetType,
  User,
  Visibility,
} from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { provenanceStamp, type ActionProvenance } from '../interactions/interactions.service';
import { SearchService, type SearchQuery } from '../search/search.service';

const GEO_INCLUDE = {
  country: { select: { name: true, iso2: true } },
  adminArea: { select: { name: true } },
  locality: { select: { name: true } },
  landmark: { select: { name: true } },
} as const;

const AGENT_MINI = {
  id: true, clientId: true, name: true, provider: true,
} as const;

const MEMBER_SELECT = {
  userId: true, role: true, createdAt: true, addedVia: true,
  user: {
    select: {
      handle: true,
      profile: { select: { displayName: true, avatarUrl: true } },
    },
  },
  addedByAgent: { select: AGENT_MINI },
} satisfies Prisma.CollectionMemberSelect;

/** Lean report card for collection items — no author field at all, so
 *  anonymous reports can't leak through this surface. */
const ITEM_REPORT_SELECT = {
  id: true, publicRef: true, title: true, description: true,
  verificationStatus: true, incidentStatus: true, reportType: true,
  publishedAt: true, anonymousDisplay: true,
  category: { select: { key: true, label: true } },
  country: { select: { iso2: true, name: true } },
  adminArea: { select: { name: true } },
  locality: { select: { name: true } },
} satisfies Prisma.IntelReportSelect;

/** Auto-refresh spec — a saved search the scheduler re-runs. */
export interface RefreshSpec {
  q?: string;
  categoryId?: string;
  subcategoryId?: string;
  countryId?: string;
  adminAreaId?: string;
  localityId?: string;
  /** 'VERIFIED' | 'CONFIRMED' | … — VerificationStatus key. */
  verification?: string;
  incidentStatus?: string;
  /** Re-run interval: 15 min … 7 days. */
  intervalMin: number;
  /** Cap per refresh run (default 25, max 50). */
  maxItems?: number;
}

const REFRESH_MIN = 15;
const REFRESH_MAX = 7 * 24 * 60;

export function validateRefreshSpec(raw: unknown): RefreshSpec {
  const o = (raw ?? {}) as Record<string, unknown>;
  const intervalMin = Number(o.intervalMin);
  if (!Number.isFinite(intervalMin) || intervalMin < REFRESH_MIN || intervalMin > REFRESH_MAX) {
    throw new BadRequestException(`refresh intervalMin must be ${REFRESH_MIN}–${REFRESH_MAX} minutes`);
  }
  const str = (k: string, max = 200) =>
    o[k] === undefined ? undefined
      : typeof o[k] !== 'string' || (o[k] as string).length > max
        ? (() => { throw new BadRequestException(`refresh.${k} must be a string ≤ ${max} chars`); })()
        : (o[k] as string);
  const maxItems = o.maxItems === undefined ? 25 : Number(o.maxItems);
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > 50) {
    throw new BadRequestException('refresh.maxItems must be an integer 1–50');
  }
  return {
    q: str('q'), categoryId: str('categoryId'), subcategoryId: str('subcategoryId'),
    countryId: str('countryId'), adminAreaId: str('adminAreaId'), localityId: str('localityId'),
    verification: str('verification', 32), incidentStatus: str('incidentStatus', 32),
    intervalMin, maxItems,
  };
}

@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
  ) {}

  private event(
    collectionId: string, action: string,
    ctx: { actorId?: string | null; agentId?: string | null; metadata?: Prisma.InputJsonValue },
  ) {
    return this.prisma.collectionEvent.create({
      data: {
        collectionId, action,
        actorId: ctx.actorId ?? null, agentId: ctx.agentId ?? null,
        metadata: ctx.metadata,
      },
    });
  }

  /* ------------------------------------------------------------ access */

  /** Read access — owner, any member, or anyone when PUBLIC. */
  private async visibleCollection(userId: string | undefined, id: string) {
    const c = await this.prisma.collection.findFirst({
      where: {
        id, deletedAt: null,
        ...(userId
          ? { OR: [
              { ownerId: userId },
              { visibility: 'PUBLIC' },
              { members: { some: { userId } } },
            ] }
          : { visibility: 'PUBLIC' }),
      },
      select: { id: true, ownerId: true, kind: true, visibility: true },
    });
    if (!c) throw new NotFoundException('Collection not found');
    return c;
  }

  /** Write access — owner or an EDITOR member. */
  private async editableCollection(userId: string, id: string, kind?: CollectionKind) {
    const c = await this.prisma.collection.findFirst({
      where: {
        id, deletedAt: null, ...(kind ? { kind } : {}),
        OR: [
          { ownerId: userId },
          { members: { some: { userId, role: 'EDITOR' } } },
        ],
      },
      select: { id: true, ownerId: true, kind: true },
    });
    if (!c) throw new NotFoundException('Collection not found');
    return c;
  }

  private async ownedCollection(userId: string, id: string, kind?: CollectionKind) {
    const c = await this.prisma.collection.findFirst({
      where: { id, ownerId: userId, deletedAt: null, ...(kind ? { kind } : {}) },
      select: { id: true },
    });
    if (!c) throw new NotFoundException('Collection not found');
    return c;
  }

  /* ------------------------------------------------------------- read */

  /** Mine + shared-with-me. */
  async list(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.collection, q, {
      where: {
        deletedAt: null,
        OR: [{ ownerId: userId }, { members: { some: { userId } } }],
      },
      include: {
        _count: { select: { items: true, geoFollows: true, members: true } },
        geoFollows: { include: GEO_INCLUDE },
        authorAgent: { select: AGENT_MINI },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** Collection detail — items with report cards, members, refresh,
   *  provenance. Readable by owner/members/anyone-if-PUBLIC. */
  async get(userId: string | undefined, id: string) {
    const base = await this.visibleCollection(userId, id);
    const c = await this.prisma.collection.findUniqueOrThrow({
      where: { id: base.id },
      include: {
        owner: {
          select: { handle: true, profile: { select: { displayName: true, avatarUrl: true } } },
        },
        authorAgent: { select: AGENT_MINI },
        members: { select: MEMBER_SELECT, orderBy: { createdAt: 'asc' } },
        items: {
          orderBy: { addedAt: 'desc' },
          select: {
            id: true, addedAt: true, addedVia: true,
            addedByAgent: { select: AGENT_MINI },
            addedBy: { select: { handle: true } },
            report: { select: ITEM_REPORT_SELECT },
          },
        },
        geoFollows: { include: GEO_INCLUDE },
        _count: { select: { items: true, members: true, events: true } },
      },
    });
    const mine = userId === c.ownerId;
    const myRole = mine
      ? 'OWNER'
      : c.members.find((m) => m.userId === userId)?.role ?? null;
    return { ...c, viewerRole: myRole, viewerId: userId ?? null };
  }

  /* ------------------------------------------------------------ write */

  async create(
    userId: string,
    dto: {
      name: string; description?: string; isPrivate?: boolean;
      visibility?: Visibility; kind?: CollectionKind;
      refreshSpec?: RefreshSpec;
    },
    provenance?: ActionProvenance,
  ) {
    const spec = dto.refreshSpec ? validateRefreshSpec(dto.refreshSpec) : null;
    const visibility: Visibility = dto.visibility
      ?? (dto.isPrivate === false ? 'PUBLIC' : 'RESTRICTED');
    if (visibility === 'FOLLOWERS_ONLY') {
      throw new BadRequestException('Collections support RESTRICTED (private) or PUBLIC — share with members for collaborative sets');
    }
    const c = await this.prisma.collection.create({
      data: {
        ownerId: userId, name: dto.name, description: dto.description,
        kind: dto.kind ?? 'CUSTOM', visibility,
        ...provenanceStamp(provenance),
        ...(spec
          ? {
              refreshSpec: spec as unknown as Prisma.InputJsonValue,
              refreshIntervalMin: spec.intervalMin,
              nextRefreshAt: new Date(Date.now() + spec.intervalMin * 60_000),
            }
          : {}),
      },
    });
    await this.event(c.id, 'created', {
      actorId: userId, agentId: provenance?.agentId,
      metadata: { visibility, kind: c.kind, hasRefresh: Boolean(spec) },
    });
    return c;
  }

  async update(
    userId: string, id: string,
    patch: { name?: string; description?: string; visibility?: Visibility },
    provenance?: ActionProvenance,
  ) {
    const c = await this.editableCollection(userId, id);
    if (patch.visibility === 'FOLLOWERS_ONLY') {
      throw new BadRequestException('Collections support RESTRICTED or PUBLIC');
    }
    const updated = await this.prisma.collection.update({
      where: { id: c.id },
      data: {
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
      },
    });
    await this.event(c.id, 'updated', {
      actorId: userId, agentId: provenance?.agentId,
      metadata: { changed: Object.keys(patch).filter((k) => (patch as never)[k] !== undefined) },
    });
    return updated;
  }

  async remove(userId: string, id: string, provenance?: ActionProvenance) {
    const c = await this.ownedCollection(userId, id);
    await this.prisma.collection.update({ where: { id: c.id }, data: { deletedAt: new Date() } });
    await this.event(c.id, 'deleted', { actorId: userId, agentId: provenance?.agentId });
    return { deleted: true };
  }

  /* ------------------------------------------------------------- items */

  /** Bulk add — dedupes against existing membership; reports must exist
   *  and be publicly visible (collections never surface restricted rows). */
  async addItems(
    userId: string, collectionId: string, reportIds: string[], provenance?: ActionProvenance,
  ) {
    const collection = await this.editableCollection(userId, collectionId);
    const unique = [...new Set(reportIds)];
    if (unique.length > 50) throw new BadRequestException('At most 50 reports per call');

    const reports = await this.prisma.intelReport.findMany({
      where: { OR: unique.map((r) => idOrPublicRef(r)), deletedAt: null },
      select: { id: true, publicRef: true, visibility: true, lifecycle: true },
    });
    const visible = reports.filter(
      (r) => r.visibility === 'PUBLIC' && r.lifecycle !== 'DRAFT',
    );
    const stamp = provenanceStamp(provenance);
    const existingRows = await this.prisma.collectionItem.findMany({
      where: { collectionId: collection.id, reportId: { in: visible.map((r) => r.id) } },
      select: { reportId: true },
    });
    const existing = new Set(existingRows.map((e) => e.reportId));
    let added = 0;
    for (const r of visible) {
      if (existing.has(r.id)) continue;
      await this.prisma.collectionItem.upsert({
        where: { collectionId_reportId: { collectionId: collection.id, reportId: r.id } },
        create: {
          collectionId: collection.id, reportId: r.id,
          addedVia: stamp.authorAgentId ? stamp.authoredVia : 'HUMAN',
          addedByAgentId: stamp.authorAgentId,
          addedById: userId,
        },
        update: {},
      });
      added += 1;
    }
    const skipped = unique.length - visible.length;
    const dupes = visible.length - added;
    if (added > 0) {
      await this.event(collection.id, 'items.added', {
        actorId: userId, agentId: provenance?.agentId,
        metadata: { added, skipped, dupes, reportIds: visible.map((r) => r.publicRef) },
      });
    }
    return { collectionId: collection.id, added, dupes, skipped };
  }

  async addItem(userId: string, collectionId: string, reportId: string, provenance?: ActionProvenance) {
    const out = await this.addItems(userId, collectionId, [reportId], provenance);
    if (out.added === 0 && out.dupes === 0) {
      const report = await this.prisma.intelReport.findFirst({
        where: { ...idOrPublicRef(reportId), deletedAt: null },
        select: { id: true },
      });
      if (!report) throw new NotFoundException('Report not found');
      throw new BadRequestException('Report is not publicly visible — it cannot join a collection');
    }
    return out;
  }

  async removeItem(userId: string, collectionId: string, reportId: string, provenance?: ActionProvenance) {
    const collection = await this.editableCollection(userId, collectionId);
    const report = await this.prisma.intelReport.findFirst({
      where: idOrPublicRef(reportId),
      select: { id: true, publicRef: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    const res = await this.prisma.collectionItem.deleteMany({
      where: { collectionId: collection.id, reportId: report.id },
    });
    if (res.count > 0) {
      await this.event(collection.id, 'items.removed', {
        actorId: userId, agentId: provenance?.agentId,
        metadata: { reportRef: report.publicRef },
      });
    }
    return { removed: res.count > 0 };
  }

  /* ----------------------------------------------------------- members */

  async share(
    user: User, collectionId: string, handle: string, role: CollectionMemberRole,
    provenance?: ActionProvenance,
  ) {
    const collection = await this.ownedCollection(user.id, collectionId);
    const clean = handle.replace(/^@/, '').trim();
    const target = await this.prisma.user.findFirst({
      where: { handle: clean, status: 'ACTIVE', deletedAt: null },
      select: { id: true, handle: true },
    });
    if (!target) throw new NotFoundException(`No active user @${clean}`);
    if (target.id === user.id) throw new BadRequestException('You own this collection already');
    const member = await this.prisma.collectionMember.upsert({
      where: { collectionId_userId: { collectionId: collection.id, userId: target.id } },
      create: {
        collectionId: collection.id, userId: target.id, role,
        invitedById: user.id,
        addedVia: provenanceStamp(provenance).authoredVia,
        addedByAgentId: provenance?.agentId ?? null,
      },
      update: { role },
      select: MEMBER_SELECT,
    });
    await this.event(collection.id, 'member.added', {
      actorId: user.id, agentId: provenance?.agentId,
      metadata: { handle: target.handle, role },
    });
    return member;
  }

  async unshare(user: User, collectionId: string, memberUserId: string, provenance?: ActionProvenance) {
    const isSelf = memberUserId === user.id;
    const collection = await this.prisma.collection.findFirst({
      where: {
        id: collectionId, deletedAt: null,
        // the owner manages everyone; a member can only remove themselves
        OR: [
          { ownerId: user.id },
          ...(isSelf ? [{ members: { some: { userId: user.id } } }] : []),
        ],
      },
      select: { id: true },
    });
    if (!collection) throw new NotFoundException('Collection not found');
    const res = await this.prisma.collectionMember.deleteMany({
      where: { collectionId: collection.id, userId: memberUserId },
    });
    if (res.count === 0) throw new NotFoundException('Not a member of this collection');
    await this.event(collection.id, 'member.removed', {
      actorId: user.id, agentId: provenance?.agentId,
      metadata: { userId: memberUserId },
    });
    return { removed: true };
  }

  /* ------------------------------------------------------- auto-refresh */

  /** Set/replace the auto-refresh spec, or disable it with null. */
  async configureRefresh(
    userId: string, collectionId: string, spec: RefreshSpec | null,
    provenance?: ActionProvenance,
  ) {
    const collection = await this.editableCollection(userId, collectionId);
    if (spec === null) {
      await this.prisma.collection.update({
        where: { id: collection.id },
        data: { refreshSpec: Prisma.DbNull, refreshIntervalMin: null, nextRefreshAt: null },
      });
      await this.event(collection.id, 'refresh.disabled', {
        actorId: userId, agentId: provenance?.agentId,
      });
      return { collectionId: collection.id, refresh: null };
    }
    const valid = validateRefreshSpec(spec);
    const next = new Date(Date.now() + valid.intervalMin * 60_000);
    await this.prisma.collection.update({
      where: { id: collection.id },
      data: {
        refreshSpec: valid as unknown as Prisma.InputJsonValue,
        refreshIntervalMin: valid.intervalMin,
        nextRefreshAt: next,
      },
    });
    await this.event(collection.id, 'refresh.configured', {
      actorId: userId, agentId: provenance?.agentId,
      metadata: { intervalMin: valid.intervalMin },
    });
    return { collectionId: collection.id, refresh: { ...valid, nextRefreshAt: next } };
  }

  /** Due collections — claimed by bumping nextRefreshAt atomically. */
  async due(now: Date, take = 25) {
    return this.prisma.collection.findMany({
      where: { deletedAt: null, nextRefreshAt: { lte: now } },
      select: { id: true, refreshIntervalMin: true },
      orderBy: { nextRefreshAt: 'asc' },
      take,
    });
  }

  /** Guard for the manual run-now endpoint — owner/EDITOR only. */
  async configureRefreshGuard(userId: string, collectionId: string) {
    await this.editableCollection(userId, collectionId);
  }

  /** Re-run the saved spec as the collection OWNER (their diplomatic
   *  scope applies) and add new matches. Item stamps are scheduled
   *  provenance — a machine put them there. */
  async runRefresh(collectionId: string, now = new Date(), opts?: { manual?: boolean }) {
    const c = await this.prisma.collection.findUnique({
      where: { id: collectionId },
      select: {
        id: true, ownerId: true, deletedAt: true,
        refreshSpec: true, refreshIntervalMin: true, authorAgentId: true,
      },
    });
    if (!c || c.deletedAt || !c.refreshSpec || !c.refreshIntervalMin) return { ran: false };

    // Claim first — concurrent ticks can't double-run. Manual runs skip
    // the claim but still push the schedule forward.
    const claimed = await this.prisma.collection.updateMany({
      where: { id: c.id, ...(opts?.manual ? {} : { nextRefreshAt: { lte: now } }) },
      data: { nextRefreshAt: new Date(now.getTime() + c.refreshIntervalMin * 60_000) },
    });
    if (claimed.count === 0) return { ran: false };

    const spec = c.refreshSpec as unknown as RefreshSpec;
    const owner = await this.prisma.user.findUnique({ where: { id: c.ownerId } });
    const stamp = provenanceStamp({ agentId: c.authorAgentId ?? undefined, scheduled: true });
    const query: SearchQuery = {
      q: spec.q, countryId: spec.countryId, adminAreaId: spec.adminAreaId,
      localityId: spec.localityId, categoryId: spec.categoryId,
      subcategoryId: spec.subcategoryId,
      verification: spec.verification as never,
      incidentStatus: spec.incidentStatus as never,
      from: new Date(now.getTime() - 24 * 3600_000).toISOString(),
      limit: spec.maxItems ?? 25,
    };

    let added = 0, scanned = 0;
    try {
      const res = await this.search.run(query, owner ?? undefined);
      const reports = (res.reports ?? []) as { id: string; publicRef: string }[];
      scanned = reports.length;
      const candidates = reports.slice(0, spec.maxItems ?? 25);
      const existingRows = await this.prisma.collectionItem.findMany({
        where: { collectionId: c.id, reportId: { in: candidates.map((r) => r.id) } },
        select: { reportId: true },
      });
      const existing = new Set(existingRows.map((e) => e.reportId));
      for (const r of candidates) {
        if (existing.has(r.id)) continue;
        await this.prisma.collectionItem.upsert({
          where: { collectionId_reportId: { collectionId: c.id, reportId: r.id } },
          create: {
            collectionId: c.id, reportId: r.id,
            addedVia: stamp.authoredVia,
            addedByAgentId: stamp.authorAgentId,
            addedById: c.ownerId,
          },
          update: {},
        });
        added += 1;
      }
    } catch (e) {
      await this.event(c.id, 'refresh.failed', {
        agentId: c.authorAgentId, metadata: { error: (e as Error).message },
      });
      await this.prisma.collection.update({
        where: { id: c.id }, data: { lastRefreshAt: now },
      });
      throw e;
    }

    await this.prisma.collection.update({
      where: { id: c.id }, data: { lastRefreshAt: now },
    });
    await this.event(c.id, 'refresh.ran', {
      agentId: c.authorAgentId,
      metadata: { scanned, added },
    });
    return { ran: true, scanned, added };
  }

  /* ------------------------------------------------------------ events */

  async events(userId: string, id: string, q: CursorQueryDto) {
    const c = await this.visibleCollection(userId, id);
    const page = await paginateById(this.prisma.collectionEvent, q, {
      where: { collectionId: c.id },
      orderBy: { createdAt: 'desc' },
      include: {
        actor: { select: { handle: true, profile: { select: { displayName: true } } } },
        agent: { select: AGENT_MINI },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  // ---- WATCH collections — named groups of followed places ----------

  private geoTargetField(type: GeoTargetType) {
    const map = {
      COUNTRY: 'countryId',
      ADMIN_AREA: 'adminAreaId',
      LOCALITY: 'localityId',
      LANDMARK: 'landmarkId',
    } as const;
    const fk = map[type];
    if (!fk) throw new BadRequestException(`Unknown geo target type '${type}'`);
    return fk;
  }

  /** Follow an area and file it under a WATCH collection. */
  async addArea(userId: string, collectionId: string, type: GeoTargetType, geoId: string) {
    const collection = await this.editableCollection(userId, collectionId, 'WATCH');
    const fk = this.geoTargetField(type);
    const existing = await this.prisma.geoFollow.findFirst({
      where: { userId: collection.ownerId, targetType: type, [fk]: geoId },
    });
    if (existing) {
      return this.prisma.geoFollow.update({
        where: { id: existing.id },
        data: { collectionId: collection.id },
        include: GEO_INCLUDE,
      });
    }
    return this.prisma.geoFollow.create({
      data: { userId: collection.ownerId, targetType: type, [fk]: geoId, collectionId: collection.id },
      include: GEO_INCLUDE,
    });
  }

  /** Remove an area from a WATCH collection (and stop following it). */
  async removeArea(userId: string, collectionId: string, followId: string) {
    await this.editableCollection(userId, collectionId, 'WATCH');
    await this.prisma.geoFollow.deleteMany({
      where: { id: followId, collectionId },
    });
    return { removed: true };
  }
}
