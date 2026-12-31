import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { AI_ADVISOR, type AdvisorReport, type AiAdvisor, type AiAnalysis } from './ai-advisor';

const SENSITIVE_CATEGORY_KEYS = new Set(['elections', 'security', 'emergency']);

/**
 * AI boundary — the engine is assistive only. Analysis returns
 * suggestions and evidence for human reviewers; nothing here ever
 * mutates verificationStatus or incidentStatus directly.
 */
@Injectable()
export class AiService {
  private readonly engineUrl = process.env.AI_ENGINE_URL ?? 'http://localhost:8000';

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_ADVISOR) private readonly advisor: AiAdvisor,
  ) {}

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

  /**
   * Full advisory analysis — the five P10 capabilities as one payload.
   * Read-only by construction: no writes, no status decisions.
   */
  async analyze(reportIdOrRef: string): Promise<AiAnalysis> {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportIdOrRef), deletedAt: null },
      select: {
        id: true, publicRef: true, title: true, description: true, countryId: true,
        category: { select: { key: true } },
        author: {
          select: {
            id: true, createdAt: true,
            profile: { select: { countryId: true } },
          },
        },
        media: { select: { sha256: true } },
        evidence: { select: { id: true, sha256: true } },
      },
    });
    if (!report) throw new NotFoundException('Report not found');

    const input: AdvisorReport = {
      id: report.id,
      publicRef: report.publicRef,
      title: report.title,
      description: report.description,
      categoryKey: report.category?.key ?? null,
      countryId: report.countryId,
      author: report.author
        ? { id: report.author.id, createdAt: report.author.createdAt, declaredCountryId: report.author.profile?.countryId ?? null }
        : null,
      mediaHashes: report.media.map((m) => m.sha256).filter((h): h is string => !!h),
      evidence: report.evidence,
    };

    const [duplicates, evidence, locationConsistency] = await Promise.all([
      this.advisor.detectDuplicates(input),
      this.advisor.compareEvidence(input),
      this.advisor.checkLocationConsistency(input),
    ]);

    return {
      reportId: report.id,
      sensitive: SENSITIVE_CATEGORY_KEYS.has(input.categoryKey ?? ''),
      duplicates,
      classification: this.advisor.classifyText(input),
      evidence,
      suspicious: this.advisor.flagSuspicious(input),
      locationConsistency,
    };
  }
}
