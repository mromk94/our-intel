import { Injectable } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

type Segment = 'global' | 'local' | 'following';

@Injectable()
export class FeedService {
  constructor(private readonly prisma: PrismaService) {}

  /** Segment-filtered report feed — real WHEREs against real tables. */
  async list(segment: Segment, q: CursorQueryDto & { adminAreaId?: string; countryId?: string; categoryId?: string }, viewer?: User) {
    const where: Prisma.IntelReportWhereInput = {
      lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
      visibility: 'PUBLIC',
      deletedAt: null,
      ...(q.countryId ? { countryId: q.countryId } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
    };

    if (segment === 'local') {
      if (q.adminAreaId) where.adminAreaId = q.adminAreaId;
      else if (viewer) {
        const followed = await this.prisma.areaFollow.findMany({
          where: { userId: viewer.id },
          select: { adminAreaId: true },
        });
        where.adminAreaId = { in: followed.map((f) => f.adminAreaId) };
      }
    }

    if (segment === 'following' && viewer) {
      const [users, areas] = await Promise.all([
        this.prisma.userFollow.findMany({ where: { followerId: viewer.id }, select: { followedId: true } }),
        this.prisma.areaFollow.findMany({ where: { userId: viewer.id }, select: { adminAreaId: true } }),
      ]);
      where.OR = [
        { authorId: { in: users.map((u) => u.followedId) } },
        { adminAreaId: { in: areas.map((a) => a.adminAreaId) } },
      ];
    }

    const page = await paginateById(this.prisma.intelReport, q, {
      where,
      select: {
        id: true, publicRef: true, title: true, description: true,
        verificationStatus: true, incidentStatus: true, publishedAt: true, createdAt: true,
        anonymousDisplay: true,
        category: { select: { key: true, label: true } },
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
        author: { select: { handle: true, profile: { select: { displayName: true, avatarUrl: true } } } },
        _count: { select: { confirmations: true, comments: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }
}
