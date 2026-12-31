import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type IntelReport, type User } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { recordReputation } from '../../common/reputation';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto, type Paginated } from '../../common/pagination/cursor';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import type { CreateIntelDto, UpdateIntelDto } from './intel.dto';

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
  _count: { select: { confirmations: true, comments: true, updates: true } },
} satisfies Prisma.IntelReportSelect;

@Injectable()
export class IntelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
  ) {}

  /** Public feed rows — anonymous reports hide their author in output. */
  private present<T extends { anonymousDisplay: boolean }>(row: T): T {
    const r = row as Record<string, unknown>;
    if (row.anonymousDisplay) r.author = null;
    delete r.anonymousDisplay;
    return row;
  }

  async create(user: User, dto: CreateIntelDto) {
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
          public_location, restricted_location, event_at, published_at,
          lifecycle, anonymous_display, language, updated_at
        ) VALUES (
          ${id}::uuid, ${publicRef}, ${user.id}::uuid,
          ${dto.reportType ?? 'OBSERVATION'}::"IntelReportType",
          ${dto.categoryId ?? null}::uuid, ${dto.subcategoryId ?? null}::uuid,
          ${dto.title ?? null}, ${dto.description}, ${dto.countryId}::uuid,
          ${dto.adminAreaId ?? null}::uuid, ${dto.localityId ?? null}::uuid,
          ${dto.landmarkId ?? null}::uuid,
          ST_GeogFromText(${`POINT(${dto.lng} ${dto.lat})`}),
          ${dto.restrictedLng != null && dto.restrictedLat != null
            ? Prisma.sql`ST_GeogFromText(${`POINT(${dto.restrictedLng} ${dto.restrictedLat})`})`
            : Prisma.sql`NULL`},
          ${dto.eventAt ? new Date(dto.eventAt) : null},
          CURRENT_TIMESTAMP, 'PUBLISHED'::"ReportLifecycle",
          ${dto.anonymousDisplay ?? false}, ${dto.language ?? 'en'}::char(5),
          CURRENT_TIMESTAMP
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
    });
    return this.findOne(id, user);
  }

  private async nextPublicRef(): Promise<string> {
    const year = new Date().getUTCFullYear();
    const [{ n }] = await this.prisma.$queryRaw<[{ n: bigint }]>`
      SELECT count(*)::bigint AS n FROM intel_reports WHERE public_ref LIKE ${`OI-${year}-%`}`;
    return `OI-${year}-${String(Number(n) + 1).padStart(4, '0')}`;
  }

  async list(q: CursorQueryDto): Promise<Paginated<unknown>> {
    const page = await paginateById<IntelReport>(this.prisma.intelReport, q, {
      where: {
        lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
        visibility: 'PUBLIC',
        deletedAt: null,
      },
      select: REPORT_SELECT,
    });
    return {
      items: page.items.map((r) => this.present(r)),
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
      },
    });
    if (!report) throw new NotFoundException('Report not found');
    if (report.visibility !== 'PUBLIC' && report.authorId !== viewer?.id) {
      throw new ForbiddenException('This report is not public');
    }
    // Diplomatic layer — restricted countries gate by residency tier.
    await this.diplomatic.assertAccess(viewer, report.country?.id ?? null);
    return this.present(report);
  }

  async update(id: string, user: User, dto: UpdateIntelDto) {
    const existing = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Report not found');
    if (existing.authorId !== user.id && user.role === 'USER') {
      throw new ForbiddenException('Only the author can edit this report');
    }

    const diff: Prisma.JsonObject = {};
    for (const key of ['title', 'description'] as const) {
      if (dto[key] !== undefined && dto[key] !== existing[key]) {
        diff[key] = { from: existing[key], to: dto[key] };
      }
    }
    if (Object.keys(diff).length === 0) return this.findOne(existing.id, user);

    await this.prisma.$transaction(async (tx) => {
      await tx.intelReport.update({
        where: { id: existing.id },
        data: { ...dto, lifecycle: 'UPDATED' },
      });
      await tx.intelRevision.create({
        data: { reportId: existing.id, editorId: user.id, diff },
      });
      await recordReputation(tx, {
        userId: user.id, kind: 'CORRECTION',
        subjectType: 'intel_report', subjectId: existing.id,
      });
    });
    return this.findOne(existing.id, user);
  }

  async remove(id: string, user: User) {
    const existing = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Report not found');
    if (existing.authorId !== user.id && user.role !== 'ADMIN' && user.role !== 'MODERATOR') {
      throw new ForbiddenException('Only the author or moderation can remove this report');
    }
    await this.prisma.intelReport.update({
      where: { id: existing.id },
      data: { lifecycle: 'RETRACTED', deletedAt: new Date(), deletedBy: user.id },
    });
    return { id: existing.id, publicRef: existing.publicRef, status: 'RETRACTED' };
  }
}
