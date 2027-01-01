import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { assertNotRestricted } from '../../common/restrictions';
import { CONTENT_STAFF } from '../../common/auth/staff-roles';
import { idOrPublicRef } from '../../common/identifiers';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { IntelService } from '../intel/intel.service';

// Hard cap of 60s is enforced by the media worker on the trimmed duration.
const CLIP_SELECT = {
  id: true,
  publicRef: true,
  title: true,
  description: true,
  verificationStatus: true,
  incidentStatus: true,
  visibility: true,
  anonymousDisplay: true,
  viewCount: true,
  publishedAt: true,
  createdAt: true,
  categoryId: true,
  category: { select: { key: true, label: true } },
  country: { select: { id: true, iso2: true, name: true } },
  adminArea: { select: { id: true, name: true } },
  locality: { select: { id: true, name: true } },
  landmark: { select: { id: true, name: true } },
  linkedReport: {
    select: {
      id: true, publicRef: true, title: true,
      verificationStatus: true, incidentStatus: true,
    },
  },
  author: {
    select: {
      id: true, handle: true,
      profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
    },
  },
  authorId: true,
  media: {
    orderBy: { position: 'asc' as const },
    select: {
      id: true, url: true, thumbnailUrl: true, captionUrl: true,
      mimeType: true, width: true, height: true, durationSec: true,
      processingStatus: true, renditions: true,
    },
  },
  _count: { select: { comments: true, confirmations: true, reposts: true, evidence: true } },
} satisfies Prisma.IntelReportSelect;

type ClipRow = Prisma.IntelReportGetPayload<{ select: typeof CLIP_SELECT }>;

@Injectable()
export class ClipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
    private readonly intel: IntelService,
  ) {}

  /** Same anonymity rule as intel/feed — authorId leaks identity. */
  private present<T extends { anonymousDisplay: boolean; authorId?: string | null }>(
    row: T,
    viewer?: User,
  ): T {
    const r = row as Record<string, unknown>;
    if (row.anonymousDisplay && row.authorId !== viewer?.id) {
      r.author = null;
      r.authorId = null;
    }
    delete r.anonymousDisplay;
    return row;
  }

  /**
   * Publish a Clip — creates a PUBLISHED CLIP report via the intel
   * pipeline (outbox event, reputation, sensitive-category escalation all
   * included), then the existing media sign/complete flow attaches the
   * video. `linkedReportId` points at the report the video documents;
   * omit it and the Clip stands alone.
   */
  async publish(user: User, dto: {
    description: string;
    title?: string;
    categoryId?: string;
    subcategoryId?: string;
    countryId: string;
    adminAreaId?: string;
    localityId?: string;
    landmarkId?: string;
    lng: number;
    lat: number;
    restrictedLng?: number;
    restrictedLat?: number;
    linkedReportId?: string;
    anonymousDisplay?: boolean;
    language?: string;
    addressText?: string;
  }) {
    await assertNotRestricted(this.prisma, user.id, 'POST_INTEL', {
      countryId: dto.countryId, adminAreaId: dto.adminAreaId, localityId: dto.localityId,
    });

    if (dto.linkedReportId) {
      const linked = await this.prisma.intelReport.findFirst({
        where: {
          ...idOrPublicRef(dto.linkedReportId),
          deletedAt: null,
          lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
        },
        select: { id: true },
      });
      if (!linked) {
        throw new BadRequestException('Linked Intel Report not found or not published');
      }
      dto.linkedReportId = linked.id;
    }

    const report = await this.intel.create(user, {
      ...dto,
      reportType: 'CLIP',
      title: dto.title ?? dto.description.slice(0, 80),
    });
    return report;
  }

  /** Single clip + stream metadata. */
  async get(id: string, viewer?: User) {
    const report = await this.prisma.intelReport.findFirst({
      where: {
        ...idOrPublicRef(id),
        reportType: 'CLIP',
        deletedAt: null,
        lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
      },
      select: CLIP_SELECT,
    });
    if (!report) throw new NotFoundException('Clip not found');
    if (report.visibility !== 'PUBLIC' && report.authorId !== viewer?.id) {
      throw new ForbiddenException('This clip is not public');
    }
    await this.diplomatic.assertAccess(viewer, report.country?.id ?? null);
    const out = this.present(report, viewer) as Record<string, unknown>;
    const video = report.media.find((m) => m.mimeType?.startsWith('video/'));
    out.stream = video
      ? {
          url: video.url,
          poster: video.thumbnailUrl,
          captions: video.captionUrl,
          durationSec: video.durationSec,
          status: video.processingStatus,
          renditions: video.renditions ?? [],
        }
      : null;
    return out;
  }

  /**
   * Discovery feed — scored on viewer relationships and evidence, never
   * raw engagement. Weights (in `score`):
   *   followed creator      +4   followed location    +3
   *   category follow       +2   same country         +1
   *   freshness decay       0→2 (exp decay over 48h)
   *   evidence quality      +0→2 (confirmations + accepted evidence)
   *   verification bonus    +1 corroborated / +2 verified
   *   engagement (views+comments) enters only as a tiny log term — an
   *   unverified viral clip can never outrank verified local intel.
   */
  async feed(q: CursorQueryDto, viewer?: User) {
    const [restricted, followed, geoFollows, catFollows, home] = await Promise.all([
      this.diplomatic.restrictedCountryIds(viewer),
      viewer
        ? this.prisma.userFollow.findMany({ where: { followerId: viewer.id }, select: { followedId: true } })
        : Promise.resolve([]),
      viewer
        ? this.prisma.geoFollow.findMany({
            where: { userId: viewer.id },
            select: { countryId: true, adminAreaId: true, localityId: true },
          })
        : Promise.resolve([]),
      viewer
        ? this.prisma.categoryFollow.findMany({ where: { userId: viewer.id }, select: { categoryId: true } })
        : Promise.resolve([]),
      viewer
        ? this.prisma.userProfile.findUnique({ where: { userId: viewer.id }, select: { countryId: true, homeLocalityId: true } })
        : Promise.resolve(null),
    ]);

    // Delegate literal — the select-typed findMany can't flow through
    // paginateById's generic boundary (same escape hatch as other callers).
    const delegate = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      findMany: (args: any) =>
        this.prisma.intelReport.findMany(args) as unknown as Promise<ClipRow[]>,
    };
    const page = await paginateById<ClipRow>(delegate, { ...q, limit: q.limit ?? 10 }, {
      where: {
        reportType: 'CLIP',
        lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
        visibility: 'PUBLIC',
        deletedAt: null,
        ...(restricted.length ? { countryId: { notIn: restricted } } : {}),
      },
      select: CLIP_SELECT,
    });

    const followedIds = new Set(followed.map((f) => f.followedId));
    const geoCountries = new Set(geoFollows.map((g) => g.countryId).filter(Boolean));
    const geoAreas = new Set(geoFollows.map((g) => g.adminAreaId).filter(Boolean));
    const geoLocalities = new Set(geoFollows.map((g) => g.localityId).filter(Boolean));
    const catIds = new Set(catFollows.map((c) => c.categoryId));
    const now = Date.now();

    const scored = page.items.map((row) => {
      let score = 0;
      if (row.authorId && followedIds.has(row.authorId)) score += 4;
      if (row.locality?.id && geoLocalities.has(row.locality.id)) score += 3;
      else if (row.adminArea?.id && geoAreas.has(row.adminArea.id)) score += 2.5;
      else if (row.country?.id && geoCountries.has(row.country.id)) score += 2;
      if (row.categoryId && catIds.has(row.categoryId)) score += 2;
      if (home?.countryId && row.country?.id === home.countryId) score += 1;
      if (home?.homeLocalityId && row.locality?.id === home.homeLocalityId) score += 1.5;

      const ageH = (now - (row.publishedAt?.getTime() ?? row.createdAt.getTime())) / 3_600_000;
      score += 2 * Math.exp(-ageH / 48); // freshness — halves every ~33h

      const evidence = row._count.confirmations + row._count.evidence;
      score += Math.min(2, Math.log1p(evidence));
      if (row.verificationStatus === 'VERIFIED') score += 2;
      else if (row.verificationStatus === 'CORROBORATED') score += 1;
      else if (row.verificationStatus === 'DISPUTED' || row.verificationStatus === 'FALSE_OR_RETRACTED') score -= 4;

      // Tiny engagement term — a tie-breaker, never the driver.
      score += Math.log1p(row.viewCount + row._count.comments) * 0.1;

      return { row, score };
    });
    scored.sort((a, b) => b.score - a.score);

    return {
      items: scored.map(({ row, score }) => {
        const out = this.present(row, viewer) as Record<string, unknown>;
        const video = row.media.find((m) => m.mimeType?.startsWith('video/'));
        out.stream = video
          ? {
              url: video.url, poster: video.thumbnailUrl, captions: video.captionUrl,
              durationSec: video.durationSec, status: video.processingStatus,
              renditions: video.renditions ?? [],
            }
          : null;
        delete (row as unknown as Record<string, unknown>).media;
        return { ...out, score: Number(score.toFixed(3)) };
      }),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * View tracking — deduplicated per viewer per UTC day (unique index);
   * anonymous views always count. `watchMs` accumulates on repeat calls
   * so watch-time analytics get real numbers.
   */
  async view(id: string, viewer: User | undefined, watchMs = 0) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), reportType: 'CLIP', deletedAt: null },
      select: { id: true, viewCount: true },
    });
    if (!report) throw new NotFoundException('Clip not found');

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    let counted = false;
    try {
      await this.prisma.intelView.create({
        data: { reportId: report.id, viewerId: viewer?.id ?? null, viewedDay: today, watchMs },
      });
      counted = true;
    } catch (e) {
      // P2002 — already viewed today; accumulate watch time only.
      if ((e as { code?: string }).code === 'P2002') {
        await this.prisma.intelView.updateMany({
          where: { reportId: report.id, viewerId: viewer?.id ?? null, viewedDay: today },
          data: { watchMs: { increment: Math.max(0, watchMs) } },
        });
      } else throw e;
    }
    if (counted) {
      await this.prisma.intelReport.update({
        where: { id: report.id },
        data: { viewCount: { increment: 1 } },
      });
    }
    return { counted, viewCount: report.viewCount + (counted ? 1 : 0) };
  }

  /** Set or replace the caption track (WebVTT URL) — author only. */
  async setCaptions(id: string, user: User, captionUrl: string | null) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(id), reportType: 'CLIP', deletedAt: null },
      select: { id: true, authorId: true },
    });
    if (!report) throw new NotFoundException('Clip not found');
    if (report.authorId !== user.id && !CONTENT_STAFF.includes(user.role)) {
      throw new ForbiddenException('Only the author can set captions');
    }
    const video = await this.prisma.intelMedia.findFirst({
      where: { reportId: report.id, kind: 'VIDEO' },
      orderBy: { position: 'asc' },
    });
    if (!video) throw new NotFoundException('No video attached yet');
    await this.prisma.intelMedia.update({ where: { id: video.id }, data: { captionUrl } });
    return { mediaId: video.id, captionUrl };
  }
}
