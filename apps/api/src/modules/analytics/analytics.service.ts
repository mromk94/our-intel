import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Server-side ingest lands in the outbox — a worker relays to the analytics sink. */
  track(userId: string, dto: { eventType: string; metadata?: Record<string, unknown> }) {
    return this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'ANALYTICS',
        aggregateId: userId,
        eventType: `analytics.${dto.eventType}`,
        payload: (dto.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  async overview(days: number) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const [users, reports, confirmations, openCases] = await Promise.all([
      this.prisma.user.count({ where: { createdAt: { gte: since }, deletedAt: null } }),
      this.prisma.intelReport.count({ where: { createdAt: { gte: since }, deletedAt: null } }),
      this.prisma.intelConfirmation.count({ where: { createdAt: { gte: since } } }),
      this.prisma.moderationCase.count({ where: { status: { in: ['OPEN', 'TRIAGED'] } } }),
    ]);
    return { windowDays: days, newUsers: users, newReports: reports, confirmations, openModerationCases: openCases };
  }
}
