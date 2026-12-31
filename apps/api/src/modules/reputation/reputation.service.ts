import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Reputation read API — returns raw per-category event counts only.
 * Deliberately NOT collapsed into a single public score.
 */
@Injectable()
export class ReputationService {
  constructor(private readonly prisma: PrismaService) {}

  async breakdown(userId: string) {
    const rows = await this.prisma.reputationEvent.groupBy({
      by: ['kind'],
      where: { userId },
      _count: { _all: true },
      _sum: { weight: true },
    });
    return {
      userId,
      categories: rows.map((r) => ({
        kind: r.kind,
        events: r._count._all,
        weightSum: r._sum.weight ?? 0,
      })),
    };
  }

  recent(userId: string, limit = 50) {
    return this.prisma.reputationEvent.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      select: {
        kind: true, subjectType: true, subjectId: true,
        weight: true, note: true, createdAt: true,
      },
    });
  }
}
