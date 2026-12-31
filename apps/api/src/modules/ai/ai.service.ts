import { Injectable, NotFoundException } from '@nestjs/common';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * AI boundary — the engine is assistive only. Triage requests go through
 * the outbox; nothing here ever mutates verificationStatus directly.
 */
@Injectable()
export class AiService {
  private readonly engineUrl = process.env.AI_ENGINE_URL ?? 'http://localhost:8000';

  constructor(private readonly prisma: PrismaService) {}

  async engineHealth() {
    try {
      const res = await fetch(`${this.engineUrl}/health`, { signal: AbortSignal.timeout(3000) });
      return { engine: res.ok ? 'up' : 'degraded', url: this.engineUrl };
    } catch {
      return { engine: 'down', url: this.engineUrl };
    }
  }

  async requestTriage(userId: string, reportIdOrRef: string) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportIdOrRef), deletedAt: null },
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    const event = await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'INTEL_REPORT',
        aggregateId: report.id,
        eventType: 'ai.triage.requested',
        payload: { requestedBy: userId },
      },
    });
    return { queued: true, outboxEventId: event.id };
  }
}
