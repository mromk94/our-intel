import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type IntelReport, type User } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { CONTENT_STAFF } from '../../common/auth/staff-roles';
import { recordReputation } from '../../common/reputation';
import { contributionKey, recordContribution } from '../../common/ledger';
import { assertNotRestricted } from '../../common/restrictions';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto, type Paginated } from '../../common/pagination/cursor';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { InteractionsService, type ActionProvenance, provenanceStamp } from '../interactions/interactions.service';
import { VerificationService } from '../verification/verification.service';
import type { CreateIntelDto, DraftIntelDto } from './intel.dto';

const REPORT_SELECT = {
  id: true,
  publicRef: true,
  reportType: true,
  title: true,
  description: true,
  verificationStatus: true,
  incidentStatus: true,
  lifecycle: true,
  visibility: true,
  anonymousDisplay: true,
  language: true,
  eventAt: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { key: true, label: true } },
  subcategory: { select: { key: true, label: true } },
  country: { select: { id: true, iso2: true, name: true } },
  adminArea: { select: { id: true, name: true } },
  locality: { select: { id: true, name: true } },
  landmark: { select: { id: true, name: true } },
  author: {
    select: {
      id: true,
      handle: true,
      profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
    },
  },
  authorId: true,
  /// Attribution — stamped server-side at write time (CONNECT-15).
  authoredVia: true,
  authorAgent: {
    select: { id: true, clientId: true, name: true, provider: true, agentType: true },
  },
  _count: { select: { confirmations: true, comments: true, updates: true } },
} satisfies Prisma.IntelReportSelect;

@Injectable()
export class IntelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
    private readonly interactions: InteractionsService,
    private readonly verification: VerificationService,
  ) {}

  /**
   * Geography normalization — composers (and agents) can name ANY depth:
   * a landmark pick, a locality hit, a browsed admin area. The publish
   * gate requires a country, so backfill missing ancestor ids from the
   * deepest provided id — and let it WIN over shallower ids, so picking
   * a Lagos locality after browsing a US area can't leave a stale
   * country behind. Only non-null columns override.
   */
  private async normalizeGeo(dto: {
    countryId?: string | null; adminAreaId?: string | null;
    localityId?: string | null; landmarkId?: string | null;
  }) {
    let { countryId, adminAreaId, localityId, landmarkId } = dto;
    if (landmarkId) {
      const lm = await this.prisma.landmark.findUnique({
        where: { id: landmarkId },
        select: { localityId: true, adminAreaId: true },
      });
      localityId = lm?.localityId ?? localityId;
      adminAreaId = lm?.adminAreaId ?? adminAreaId;
    }
    if (localityId) {
      const l = await this.prisma.locality.findUnique({
        where: { id: localityId },
        select: { adminAreaId: true, countryId: true },
      });
      adminAreaId = l?.adminAreaId ?? adminAreaId;
      countryId = l?.countryId ?? countryId;
    }
    if (adminAreaId) {
      const a = await this.prisma.administrativeArea.findUnique({
        where: { id: adminAreaId },
        select: { countryId: true },
      });
      countryId = a?.countryId ?? countryId;
    }
    return { countryId, adminAreaId, localityId, landmarkId };
  }

  /**
   * Public rows — anonymous reports hide BOTH author fields. `authorId`
   * must be nulled too or the relation strip does nothing; staff
   * deanonymization goes through the audited reveal endpoint instead.
   */
  private present<T extends { anonymousDisplay: boolean; authorId?: string | null }>(
    row: T,
    viewer?: User,
  ): T {
    const r = row as Record<string, unknown>;
    if (row.anonymousDisplay && row.authorId !== viewer?.id) {
      r.author = null;
      r.authorId = null;
      // The filing agent resolves to the author — strip it too, or the
      // agent id deanonymizes a report the user marked anonymous.
      r.authorAgent = null;
      r.authorAgentId = null;
    }
    delete r.anonymousDisplay;
    return row;
  }

  async create(user: User, dto: CreateIntelDto) {
    const geo = await this.normalizeGeo(dto);
    await assertNotRestricted(this.prisma, user.id, 'POST_INTEL', {
      countryId: geo.countryId, adminAreaId: geo.adminAreaId, localityId: geo.localityId,
    });
    // Same publish gate the draft path enforces — category must be live,
    // subcategory must belong to it.
    const [category, subcategory] = await Promise.all([
      dto.categoryId
        ? this.prisma.intelCategory.findUnique({ where: { id: dto.categoryId } })
        : null,
      dto.subcategoryId
        ? this.prisma.intelSubcategory.findUnique({ where: { id: dto.subcategoryId } })
        : null,
    ]);
    if (dto.categoryId && (!category || !category.isActive)) {
      throw new BadRequestException('The selected category is not available');
    }
    if (dto.subcategoryId && (!subcategory || !subcategory.isActive || subcategory.categoryId !== dto.categoryId)) {
      throw new BadRequestException('The selected subcategory is not valid for this category');
    }
    const publicRef = await this.nextPublicRef();
    // Prisma cannot `create` this model — public_location is a required
    // Unsupported geography column — so the insert is raw SQL with
    // ST_GeogFromText for both location columns, inside the same tx as
    // the outbox event.
    const id = crypto.randomUUID();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO intel_reports (
          id, public_ref, author_id, report_type, category_id, subcategory_id,
          title, description, country_id, admin_area_id, locality_id, landmark_id,
          address_text, public_location, restricted_location, event_at, published_at,
          lifecycle, anonymous_display, language, linked_report_id, updated_at
        ) VALUES (
          ${id}::uuid, ${publicRef}, ${user.id}::uuid,
          ${dto.reportType ?? 'OBSERVATION'}::"IntelReportType",
          ${dto.categoryId ?? null}::uuid, ${dto.subcategoryId ?? null}::uuid,
          ${dto.title ?? null}, ${dto.description}, ${geo.countryId ?? null}::uuid,
          ${geo.adminAreaId ?? null}::uuid, ${geo.localityId ?? null}::uuid,
          ${geo.landmarkId ?? null}::uuid, ${dto.addressText ?? null},
          ST_GeogFromText(${`POINT(${dto.lng} ${dto.lat})`}),
          ${dto.restrictedLng != null && dto.restrictedLat != null
            ? Prisma.sql`ST_GeogFromText(${`POINT(${dto.restrictedLng} ${dto.restrictedLat})`})`
            : Prisma.sql`NULL`},
          ${dto.eventAt ? new Date(dto.eventAt) : null},
          CURRENT_TIMESTAMP, 'PUBLISHED'::"ReportLifecycle",
          ${dto.anonymousDisplay ?? false}, ${dto.language ?? 'en'}::char(5),
          ${dto.linkedReportId ?? null}::uuid, CURRENT_TIMESTAMP
        )`;
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INTEL_REPORT',
          aggregateId: id,
          eventType: 'intel.report.published',
          payload: { publicRef, authorId: user.id },
        },
      });
      await recordReputation(tx, {
        userId: user.id, kind: 'ORIGINAL_REPORT',
        subjectType: 'intel_report', subjectId: id,
      });
      await recordContribution(tx, {
        userId: user.id, contributionType: 'REPORT_SUBMITTED',
        sourceType: 'intel_report', sourceId: id,
        countryId: geo.countryId, adminAreaId: geo.adminAreaId,
        localityId: geo.localityId,
        idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', id),
      });
    });
    // Sensitive categories enter the human review queue automatically.
    await this.verification.escalateIfSensitive(id);
    return this.findOne(id, user);
  }

  // ------------------------------------------------------------------
  // Composer: drafts → publish → lifecycle transitions
  // ------------------------------------------------------------------

  /**
   * Create a draft — every field optional. Drafts are the server's
   * autosave target: a composer crash never loses work. Nothing leaves
   * the device publicly until `publish()` validates and transitions.
   */
  async createDraft(
    user: User, dto: DraftIntelDto,
    provenance?: { via: 'HUMAN' | 'AI_ASSISTED'; agentId?: string },
  ) {
    const id = crypto.randomUUID();
    const publicRef = await this.nextPublicRef();
    const hasPoint = dto.lng != null && dto.lat != null;
    const geo = await this.normalizeGeo(dto);
    await this.prisma.$executeRaw`
      INSERT INTO intel_reports (
        id, public_ref, author_id, report_type, category_id, subcategory_id,
        title, description, country_id, admin_area_id, locality_id, landmark_id,
        address_text, public_location, restricted_location, event_at,
        lifecycle, anonymous_display, language, authored_via, author_agent_id, updated_at
      ) VALUES (
        ${id}::uuid, ${publicRef}, ${user.id}::uuid,
        ${dto.reportType ?? 'OBSERVATION'}::"IntelReportType",
        ${dto.categoryId ?? null}::uuid, ${dto.subcategoryId ?? null}::uuid,
        ${dto.title ?? null}, ${dto.description ?? ''}, ${geo.countryId ?? null}::uuid,
        ${geo.adminAreaId ?? null}::uuid, ${geo.localityId ?? null}::uuid,
        ${geo.landmarkId ?? null}::uuid, ${dto.addressText ?? null},
        ${hasPoint
          ? Prisma.sql`ST_GeogFromText(${`POINT(${dto.lng} ${dto.lat})`})`
          : Prisma.sql`NULL`},
        ${dto.restrictedLng != null && dto.restrictedLat != null
          ? Prisma.sql`ST_GeogFromText(${`POINT(${dto.restrictedLng} ${dto.restrictedLat})`})`
          : Prisma.sql`NULL`},
        ${dto.eventAt ? new Date(dto.eventAt) : null},
        'DRAFT'::"ReportLifecycle",
        ${dto.anonymousDisplay ?? false}, ${dto.language ?? 'en'}::char(5),
        ${provenance?.via ?? 'HUMAN'}::"ReportProvenance",
        ${provenance?.agentId ?? null}::uuid,
        CURRENT_TIMESTAMP
      )`;
    return this.findOne(id, user);
  }

  /** Draft autosave — updates any composer field, no revision recorded. */
  async updateDraft(id: string, user: User, dto: DraftIntelDto) {
    const existing = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Report not found');
    if (existing.authorId !== user.id) {
      throw new ForbiddenException('Only the author can edit a draft');
    }
    if (existing.lifecycle !== 'DRAFT') {
      throw new BadRequestException('Only drafts use this update path — published reports record revisions');
    }

    const geo = await this.normalizeGeo(dto);
    await this.prisma.intelReport.update({
      where: { id: existing.id },
      data: {
        reportType: dto.reportType,
        categoryId: dto.categoryId,
        subcategoryId: dto.subcategoryId,
        title: dto.title,
        description: dto.description,
        countryId: geo.countryId,
        adminAreaId: geo.adminAreaId,
        localityId: geo.localityId,
        landmarkId: geo.landmarkId,
        addressText: dto.addressText,
        eventAt: dto.eventAt ? new Date(dto.eventAt) : undefined,
        anonymousDisplay: dto.anonymousDisplay,
        language: dto.language,
      },
    });
    // Location columns live outside Prisma's typed surface.
    if (dto.lng != null && dto.lat != null) {
      await this.prisma.$executeRaw`
        UPDATE intel_reports
        SET public_location = ST_GeogFromText(${`POINT(${dto.lng} ${dto.lat})`})
        WHERE id = ${existing.id}::uuid`;
    }
    if (dto.restrictedLng != null && dto.restrictedLat != null) {
      await this.prisma.$executeRaw`
        UPDATE intel_reports
        SET restricted_location = ST_GeogFromText(${`POINT(${dto.restrictedLng} ${dto.restrictedLat})`})
        WHERE id = ${existing.id}::uuid`;
    }
    return this.findOne(existing.id, user);
  }

  /** My drafts — powers "continue where you left off" in the composer. */
  async listDrafts(user: User) {
    return this.prisma.intelReport.findMany({
      where: { authorId: user.id, lifecycle: 'DRAFT', deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      select: {
        ...REPORT_SELECT,
        media: { orderBy: { position: 'asc' } },
      },
    });
  }

  /**
   * Publish gate — the ONLY path a draft becomes public through.
   * Server-side authoritative validation: no amount of client trickery
   * publishes a report missing a country, a meaningful area, a category,
   * or a substantive description.
   */
  async publish(
    id: string, user: User,
    provenance?: ActionProvenance,
  ) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
    });
    if (!report) throw new NotFoundException('Report not found');
    if (report.authorId !== user.id) {
      throw new ForbiddenException('Only the author can publish this report');
    }
    if (report.lifecycle !== 'DRAFT') {
      throw new BadRequestException(`Report is already ${report.lifecycle.toLowerCase()}`);
    }
    // Backfill ancestor ids from the deepest geo pick — drafts written
    // before normalization (or via thin clients) publish with a full
    // hierarchy; persisted so the gates below read real columns.
    const geo = await this.normalizeGeo(report);
    if (
      geo.countryId !== report.countryId || geo.adminAreaId !== report.adminAreaId ||
      geo.localityId !== report.localityId
    ) {
      await this.prisma.intelReport.update({
        where: { id: report.id },
        data: { countryId: geo.countryId, adminAreaId: geo.adminAreaId, localityId: geo.localityId },
      });
      report.countryId = geo.countryId ?? null;
      report.adminAreaId = geo.adminAreaId ?? null;
      report.localityId = geo.localityId ?? null;
    }
    await assertNotRestricted(this.prisma, user.id, 'POST_INTEL', {
      countryId: report.countryId, adminAreaId: report.adminAreaId, localityId: report.localityId,
    });

    const failures: string[] = [];
    if ((report.description ?? '').trim().length < 20) {
      failures.push('Description must be at least 20 characters');
    }
    if (!report.countryId) failures.push('A country is required');
    if (!report.categoryId) failures.push('A category is required');

    // Derive the public point from the chosen geography when the user
    // didn't give coordinates — landmark → locality → admin-area center.
    await this.prisma.$executeRaw`
      UPDATE intel_reports r SET public_location = COALESCE(
        (SELECT l.location FROM landmarks l WHERE l.id = r.landmark_id),
        (SELECT l.location FROM localities l WHERE l.id = r.locality_id),
        (SELECT a.center FROM administrative_areas a WHERE a.id = r.admin_area_id)
      )
      WHERE r.id = ${report.id}::uuid AND r.public_location IS NULL`;

    const [hasLocation, category, subcategory] = await Promise.all([
      this.prisma.$queryRaw<[{ ok: boolean }]>`
        SELECT (public_location IS NOT NULL) AS ok
        FROM intel_reports WHERE id = ${report.id}::uuid`,
      report.categoryId
        ? this.prisma.intelCategory.findUnique({ where: { id: report.categoryId } })
        : null,
      report.subcategoryId
        ? this.prisma.intelSubcategory.findUnique({ where: { id: report.subcategoryId } })
        : null,
    ]);
    // "A country and a meaningful area" — area id, locality, or coordinates.
    if (report.countryId && !report.adminAreaId && !report.localityId && !hasLocation[0].ok) {
      failures.push('An administrative area, locality, or coordinates are required');
    }
    if (report.categoryId && (!category || !category.isActive)) {
      failures.push('The selected category is no longer available');
    }
    if (
      report.subcategoryId &&
      (!subcategory || !subcategory.isActive || subcategory.categoryId !== report.categoryId)
    ) {
      failures.push('The selected subcategory is not valid for this category');
    }
    if (failures.length) {
      throw new BadRequestException({ message: 'Report cannot be published', failures });
    }

    // Provenance finalizes at publish — stamped from the trusted caller
    // context, never from request input.
    const finalVia = provenance?.agentId
      ? provenance.scheduled ? 'AGENT_SCHEDULED'
        : provenance.approved ? 'AI_PREPARED_HUMAN_APPROVED' : 'AGENT_SUBMITTED'
      : report.authoredVia === 'AI_ASSISTED' ? 'AI_PREPARED_HUMAN_APPROVED' : report.authoredVia;

    await this.prisma.$transaction(async (tx) => {
      await tx.intelReport.update({
        where: { id: report.id },
        data: {
          lifecycle: 'PUBLISHED', publishedAt: new Date(),
          authoredVia: finalVia,
          authorAgentId: provenance?.agentId ?? report.authorAgentId,
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INTEL_REPORT',
          aggregateId: report.id,
          eventType: 'intel.report.published',
          payload: { publicRef: report.publicRef, authorId: user.id },
        },
      });
      await recordReputation(tx, {
        userId: user.id, kind: 'ORIGINAL_REPORT',
        subjectType: 'intel_report', subjectId: report.id,
      });
      await recordContribution(tx, {
        userId: user.id, contributionType: 'REPORT_SUBMITTED',
        sourceType: 'intel_report', sourceId: report.id,
        countryId: report.countryId, adminAreaId: report.adminAreaId,
        localityId: report.localityId,
        idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', report.id),
      });
    });
    // Sensitive categories enter the human review queue automatically.
    await this.verification.escalateIfSensitive(report.id);
    return this.findOne(report.id, user);
  }

  /** Author issues a correction — public lifecycle marker + revision note. */
  async correct(id: string, user: User, reason?: string, provenance?: ActionProvenance) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
    });
    if (!report) throw new NotFoundException('Report not found');
    if (report.authorId !== user.id) {
      throw new ForbiddenException('Only the author can correct this report');
    }
    if (!['PUBLISHED', 'UPDATED'].includes(report.lifecycle)) {
      throw new BadRequestException(`A ${report.lifecycle.toLowerCase()} report cannot be corrected`);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.intelReport.update({
        where: { id: report.id },
        data: { lifecycle: 'CORRECTED' },
      });
      await tx.intelRevision.create({
        data: {
          reportId: report.id, editorId: user.id,
          diff: { lifecycle: { from: report.lifecycle, to: 'CORRECTED' } },
          reason: reason ?? 'Author correction',
          ...provenanceStamp(provenance),
        },
      });
      await recordReputation(tx, {
        userId: user.id, kind: 'CORRECTION',
        subjectType: 'intel_report', subjectId: report.id,
      });
      await recordContribution(tx, {
        userId: user.id, contributionType: 'CORRECTION_ACCEPTED',
        sourceType: 'intel_report', sourceId: report.id,
        countryId: report.countryId, adminAreaId: report.adminAreaId,
        localityId: report.localityId,
        // Multiple corrections on one report are distinct qualifying actions.
        idempotencyKey: contributionKey('CORRECTION_ACCEPTED', 'intel_report', report.id, crypto.randomUUID()),
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INTEL_REPORT', aggregateId: report.id,
          eventType: 'intel.report.updated',
          payload: { publicRef: report.publicRef, correction: true, reason: reason ?? 'Author correction', by: user.id },
        },
      });
    });
    return this.findOne(report.id, user);
  }

  /** Append-only revision trail — public for published reports. */
  async revisions(id: string, viewer?: User) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
      select: { id: true, authorId: true, lifecycle: true, anonymousDisplay: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    if (report.lifecycle === 'DRAFT' && report.authorId !== viewer?.id) {
      throw new NotFoundException('Report not found');
    }
    const rows = await this.prisma.intelRevision.findMany({
      where: { reportId: report.id },
      orderBy: { createdAt: 'asc' },
      include: {
        editor: { select: { handle: true, profile: { select: { displayName: true } } } },
        authorAgent: { select: { id: true, clientId: true, name: true, provider: true } },
      },
    });
    // Anonymous reports — attribution must not deanonymize, via either
    // the human editor or the filing agent.
    const anonymized = report.anonymousDisplay && report.authorId !== viewer?.id;
    return {
      items: anonymized
        ? rows.map((r) => ({ ...r, editor: null, authorAgent: null, editorId: null, authorAgentId: null }))
        : rows,
    };
  }

  private async nextPublicRef(): Promise<string> {
    const year = new Date().getUTCFullYear();
    const [{ n }] = await this.prisma.$queryRaw<[{ n: bigint }]>`
      SELECT count(*)::bigint AS n FROM intel_reports WHERE public_ref LIKE ${`OI-${year}-%`}`;
    return `OI-${year}-${String(Number(n) + 1).padStart(4, '0')}`;
  }

  async list(q: CursorQueryDto, viewer?: User): Promise<Paginated<unknown>> {
    const page = await paginateById<IntelReport>(this.prisma.intelReport, q, {
      where: {
        lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
        visibility: 'PUBLIC',
        deletedAt: null,
      },
      select: REPORT_SELECT,
    });
    return {
      items: page.items.map((r) => this.present(r, viewer)),
      nextCursor: page.nextCursor,
    };
  }

  async findOne(id: string, viewer?: User) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
      select: {
        ...REPORT_SELECT,
        media: { orderBy: { position: 'asc' } },
        evidence: { where: { status: { not: 'REJECTED' } }, orderBy: { createdAt: 'asc' } },
        updates: { orderBy: { createdAt: 'desc' }, take: 10 },
        tags: { select: { name: true } },
        incidents: {
          select: { incident: { select: { publicRef: true, title: true, status: true } } },
        },
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    const isStaff = viewer?.role === 'PLATFORM_ADMIN' || viewer?.role === 'MODERATOR';
    // Drafts and withdrawn reports are never publicly readable.
    if (
      report.lifecycle !== 'PUBLISHED' &&
      report.lifecycle !== 'UPDATED' &&
      report.lifecycle !== 'CORRECTED' &&
      report.authorId !== viewer?.id &&
      !isStaff
    ) {
      throw new NotFoundException('Report not found');
    }
    if (report.visibility !== 'PUBLIC' && report.authorId !== viewer?.id && !isStaff) {
      throw new ForbiddenException('This report is not public');
    }
    // Diplomatic layer — restricted countries gate by residency tier.
    await this.diplomatic.assertAccess(viewer, report.country?.id ?? null);
    const out = this.present(report, viewer) as Record<string, unknown>;
    // Incident-room membership (Prompt 16) — chips link into /incidents/:ref.
    out.incidents = (report.incidents ?? []).map((ir) => ir.incident);
    // Evidence trail — uploader-controlled visibility: allowPublicView=false
    // hides the item from everyone except the submitter and staff. The raw
    // relation rows never reach the client (submitterId stays server-side).
    out.evidence = (report.evidence ?? [])
      .filter((e) => e.allowPublicView || e.submitterId === viewer?.id || isStaff)
      .map((e) => ({
        id: e.id, kind: e.kind, url: e.url, mimeType: e.mimeType,
        note: e.note, status: e.status, createdAt: e.createdAt,
        mine: e.submitterId === viewer?.id,
        publicView: e.allowPublicView,
      }));
    if (viewer) {
      out.viewer = await this.interactions.viewerState(report.id, viewer);
    }
    return out;
  }

  async update(id: string, user: User, dto: DraftIntelDto, provenance?: ActionProvenance) {
    const existing = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Report not found');
    if (existing.authorId !== user.id && !CONTENT_STAFF.includes(user.role)) {
      throw new ForbiddenException('Only the author can edit this report');
    }
    if (existing.lifecycle === 'DRAFT') {
      // Drafts autosave through the draft path — no revision noise.
      return this.updateDraft(id, user, dto);
    }

    // Published reports only allow text edits — geography/category/type are
    // immutable after publication so the audit trail stays meaningful.
    if (dto.description !== undefined && dto.description.trim().length < 20) {
      throw new BadRequestException('Description must be at least 20 characters');
    }
    const patch = {
      title: dto.title,
      description: dto.description,
      addressText: dto.addressText,
    };
    const diff: Prisma.JsonObject = {};
    for (const key of ['title', 'description'] as const) {
      if (patch[key] !== undefined && patch[key] !== existing[key]) {
        diff[key] = { from: existing[key], to: patch[key] };
      }
    }
    if (Object.keys(diff).length === 0) return this.findOne(existing.id, user);

    await this.prisma.$transaction(async (tx) => {
      await tx.intelReport.update({
        where: { id: existing.id },
        data: {
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.addressText !== undefined ? { addressText: patch.addressText } : {}),
          lifecycle: 'UPDATED',
        },
      });
      await tx.intelRevision.create({
        data: { reportId: existing.id, editorId: user.id, diff, ...provenanceStamp(provenance) },
      });
      await recordReputation(tx, {
        userId: user.id, kind: 'CORRECTION',
        subjectType: 'intel_report', subjectId: existing.id,
      });
      await recordContribution(tx, {
        userId: user.id, contributionType: 'CORRECTION_ACCEPTED',
        sourceType: 'intel_report', sourceId: existing.id,
        countryId: existing.countryId, adminAreaId: existing.adminAreaId,
        localityId: existing.localityId,
        idempotencyKey: contributionKey('CORRECTION_ACCEPTED', 'intel_report', existing.id, crypto.randomUUID()),
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'INTEL_REPORT', aggregateId: existing.id,
          eventType: 'intel.report.updated',
          payload: { publicRef: existing.publicRef, fields: Object.keys(diff), by: user.id },
        },
      });
    });
    return this.findOne(existing.id, user);
  }

  /**
   * Withdrawal — author retracts (RETRACTED, recoverable intent); staff
   * remove for policy (REMOVED + deletionReason, hard audit trail).
   */
  async remove(id: string, user: User, reason?: string) {
    const existing = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Report not found');
    const isStaff = user.role === 'PLATFORM_ADMIN' || user.role === 'MODERATOR';
    if (existing.authorId !== user.id && !isStaff) {
      throw new ForbiddenException('Only the author or moderation can remove this report');
    }
    const byStaff = isStaff && existing.authorId !== user.id;
    await this.prisma.$transaction(async (tx) => {
      await tx.intelReport.update({
        where: { id: existing.id },
        data: {
          lifecycle: byStaff ? 'REMOVED' : 'RETRACTED',
          deletedAt: new Date(),
          deletedBy: user.id,
          deletionReason: reason ?? (byStaff ? 'Removed by moderation' : 'Retracted by author'),
        },
      });
      if (byStaff) {
        await tx.outboxEvent.create({
          data: {
            aggregateType: 'INTEL_REPORT',
            aggregateId: existing.id,
            eventType: 'intel.report.removed',
            payload: { publicRef: existing.publicRef, by: user.id, reason },
          },
        });
      }
    });
    return {
      id: existing.id,
      publicRef: existing.publicRef,
      status: byStaff ? 'REMOVED' : 'RETRACTED',
    };
  }
}
