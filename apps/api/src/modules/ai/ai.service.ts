import { Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { AI_ADVISOR, type AdvisorReport, type AiAdvisor, type AiAnalysis } from './ai-advisor';
import { LLM_PROVIDER, type LlmProvider } from './llm.provider';

const SENSITIVE_CATEGORY_KEYS = new Set(['elections', 'security', 'emergency']);

/**
 * AI boundary — the engine is assistive only. Analysis returns
 * suggestions and evidence for human reviewers; nothing here ever
 * mutates verificationStatus or incidentStatus directly.
 */
@Injectable()
export class AiService {
  private readonly log = new Logger(AiService.name);
  private readonly engineUrl = process.env.AI_ENGINE_URL ?? 'http://localhost:8000';

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_ADVISOR) private readonly advisor: AiAdvisor,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    private readonly config: ConfigService,
  ) {}

  async engineHealth() {
    try {
      const res = await fetch(`${this.engineUrl}/health`, { signal: AbortSignal.timeout(3000) });
      return { engine: res.ok ? 'up' : 'degraded', url: this.engineUrl };
    } catch {
      return { engine: 'down', url: this.engineUrl };
    }
  }

  /**
   * Composer assist — runs while the user is still drafting, before a
   * report exists. Same advisory boundary as post-publish analysis:
   * everything returned is a rejectable suggestion, never a mutation.
   * Pure heuristics + retrieval over public rows — no external calls, so
   * it's safe to invoke on every debounced keystroke burst.
   */
  async composeSuggestions(input: { text: string; title?: string; countryId?: string; adminAreaId?: string }) {
    const draftShape: AdvisorReport = {
      id: 'compose', publicRef: 'COMPOSE',
      title: input.title ?? null,
      description: input.text,
      categoryKey: null, countryId: input.countryId ?? null,
      author: null, mediaHashes: [], evidence: [],
    };
    const classification = this.advisor.classifyText(draftShape);

    // Map suggested keys → live ids so the composer can apply directly.
    const category = classification.suggestedCategoryKey
      ? await this.prisma.intelCategory.findFirst({
          where: { key: classification.suggestedCategoryKey, isActive: true },
          select: { id: true, key: true, label: true },
        })
      : null;
    const subcategories = category && classification.suggestedSubcategoryKeys.length
      ? await this.prisma.intelSubcategory.findMany({
          where: { categoryId: category.id, key: { in: classification.suggestedSubcategoryKeys }, isActive: true },
          select: { id: true, key: true, label: true },
        })
      : [];

    // Title suggestion — deterministic extractive: first clause, ≤80 chars.
    let titleSuggestion: string | null = null;
    if (!input.title?.trim()) {
      const first = input.text.split(/[.!?\n]/)[0]?.trim() ?? '';
      if (first.length >= 12) {
        titleSuggestion = first.length <= 80 ? first : `${first.slice(0, first.lastIndexOf(' ', 80))}…`;
      }
    }

    // Related open incidents — same geography, so the user can attach to
    // an existing situation instead of fragmenting the record.
    const relatedIncidents = await this.prisma.incident.findMany({
      where: {
        deletedAt: null,
        status: { in: ['DEVELOPING', 'ACTIVE'] },
        ...(input.countryId ? { countryId: input.countryId } : {}),
        ...(input.adminAreaId ? { adminAreaId: input.adminAreaId } : {}),
        ...(category ? { categoryId: category.id } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: {
        id: true, publicRef: true, title: true, status: true,
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        _count: { select: { reports: true } },
      },
    });

    return {
      classification: {
        ...classification,
        category,
        subcategories,
        sensitive: SENSITIVE_CATEGORY_KEYS.has(classification.suggestedCategoryKey ?? ''),
      },
      titleSuggestion,
      relatedIncidents,
    };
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

  /** Async triage — invoked by the outbox relay on ai.triage.requested.
   *  Runs the same advisory analysis as the sync endpoint and stores the
   *  result for later retrieval. Never mutates the report. */
  async runTriage(reportId: string, requestedBy: string | null) {
    const analysis = await this.analyze(reportId);
    const [row, report] = await Promise.all([
      this.prisma.aiTriageResult.create({
        data: { reportId: analysis.reportId, requestedBy, payload: analysis as object },
        select: { id: true, createdAt: true },
      }),
      this.prisma.intelReport.findUnique({ where: { id: analysis.reportId }, select: { publicRef: true } }),
    ]);
    return { resultId: row.id, publicRef: report?.publicRef ?? analysis.reportId, analysis };
  }

  /** Latest stored triage results for a report. */
  async triageResults(reportIdOrRef: string) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportIdOrRef), deletedAt: null },
      select: { id: true, publicRef: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    const rows = await this.prisma.aiTriageResult.findMany({
      where: { reportId: report.id },
      orderBy: { createdAt: 'desc' }, take: 10,
      select: { id: true, payload: true, createdAt: true, requestedBy: true },
    });
    return { report: report.publicRef, results: rows };
  }

  /**
   * Incident clustering (PROMPT 18.A) — groups recently-published reports
   * by (country, admin area, category, 72h bucket) and returns clusters
   * that may belong to the same incident. Suggestion-only; staff decide
   * whether to open/attach an incident.
   */
  async clusterIncidents(opts: { daysBack?: number; minSize?: number } = {}) {
    const daysBack = Math.min(opts.daysBack ?? 3, 30);
    const minSize = Math.max(opts.minSize ?? 2, 2);
    const since = new Date(Date.now() - daysBack * 86400_000);

    const rows = await this.prisma.intelReport.findMany({
      where: {
        deletedAt: null,
        lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
        publishedAt: { gte: since },
      },
      select: {
        id: true, publicRef: true, title: true, publishedAt: true,
        verificationStatus: true,
        country: { select: { id: true, name: true } },
        adminArea: { select: { id: true, name: true } },
        locality: { select: { id: true, name: true } },
        category: { select: { key: true } },
      },
      orderBy: { publishedAt: 'desc' },
      take: 2000,
    });

    // Group by geo+category; within a bucket, split by 72h windows.
    const buckets = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = `${r.country?.id ?? 'x'}:${r.adminArea?.id ?? 'x'}:${r.category?.key ?? 'none'}`;
      (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(r);
    }

    const clusters = [];
    for (const reports of buckets.values()) {
      reports.sort((a, b) => (a.publishedAt?.getTime() ?? 0) - (b.publishedAt?.getTime() ?? 0));
      let window: typeof rows = [];
      for (const r of reports) {
        const t = r.publishedAt?.getTime() ?? 0;
        if (window.length && t - (window[0].publishedAt?.getTime() ?? 0) > 72 * 3600_000) {
          if (window.length >= minSize) clusters.push(this.clusterPayload(window));
          window = [];
        }
        window.push(r);
      }
      if (window.length >= minSize) clusters.push(this.clusterPayload(window));
    }
    return clusters.sort((a, b) => b.reportCount - a.reportCount);
  }

  private clusterPayload(reports: Array<{
    id: string; publicRef: string; title: string | null;
    publishedAt: Date | null; verificationStatus: string;
    country: { name: string } | null; adminArea: { name: string } | null;
    locality: { name: string } | null; category: { key: string } | null;
  }>) {
    const localities = new Set(reports.map((r) => r.locality?.name).filter(Boolean));
    return {
      reportCount: reports.length,
      category: reports[0].category?.key ?? null,
      place: [localities.size <= 2 ? [...localities].join(' & ') : reports[0].adminArea?.name,
        reports[0].adminArea?.name && localities.size > 2 ? reports[0].adminArea.name : null,
        reports[0].country?.name].filter(Boolean).join(', '),
      windowStart: reports[0].publishedAt,
      windowEnd: reports[reports.length - 1].publishedAt,
      verificationMix: {
        verified: reports.filter((r) => ['VERIFIED', 'CORROBORATED'].includes(r.verificationStatus)).length,
        unverified: reports.filter((r) => r.verificationStatus === 'UNVERIFIED').length,
        disputed: reports.filter((r) => ['DISPUTED', 'FALSE_OR_RETRACTED'].includes(r.verificationStatus)).length,
      },
      reports: reports.map((r) => ({ ref: r.publicRef, title: r.title, verificationStatus: r.verificationStatus })),
      suggestion: `Consider reviewing as one incident — ${reports.length} reports, same area+category within 72h.`,
    };
  }

  /** Provider-gated translation — extractive provider can't translate,
   *  so without an external model configured this is an honest 503. */
  async translate(text: string, targetLang: string) {
    if (!this.llm.external || !this.llm.translate) {
      throw new ServiceUnavailableException(
        'Translation requires an external AI provider (AI_EXTERNAL_ENABLED + AI_LLM_*). The local extractive provider does not translate.',
      );
    }
    const out = await this.llm.translate(text.slice(0, 4000), targetLang);
    if (!out) throw new ServiceUnavailableException('Translation provider unreachable');
    return { text: out, targetLang, provider: this.llm.name };
  }

  /** Provider status — which engine answers synthesis calls. */
  providerStatus() {
    return {
      provider: this.llm.name,
      external: this.llm.external,
      externalEnabled: this.config.get<boolean>('llm.externalEnabled'),
      engineUrl: this.engineUrl,
    };
  }
}
