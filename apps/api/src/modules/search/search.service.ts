import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { CursorQueryDto } from '../../common/pagination/cursor';

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  /** Real text search across reports, users and localities (trigram lands in Prompt 11). */
  async run(q: CursorQueryDto & { q: string }) {
    const term = q.q;
    const [reports, users, places] = await Promise.all([
      this.prisma.intelReport.findMany({
        where: {
          deletedAt: null,
          visibility: 'PUBLIC',
          lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { description: { contains: term, mode: 'insensitive' } },
            { publicRef: { contains: term, mode: 'insensitive' } },
          ],
        },
        select: {
          id: true, publicRef: true, title: true, description: true,
          verificationStatus: true, publishedAt: true, createdAt: true,
          country: { select: { iso2: true, name: true } },
          adminArea: { select: { name: true } },
        },
        take: q.limit ?? 20,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          OR: [
            { handle: { contains: term, mode: 'insensitive' } },
            { profile: { displayName: { contains: term, mode: 'insensitive' } } },
          ],
        },
        select: {
          handle: true,
          profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
        },
        take: 10,
      }),
      this.prisma.locality.findMany({
        where: { name: { contains: term, mode: 'insensitive' } },
        select: {
          id: true, name: true, kind: true,
          adminArea: { select: { name: true } },
          country: { select: { iso2: true, name: true } },
        },
        take: 10,
      }),
    ]);
    return { reports, people: users, places };
  }
}
