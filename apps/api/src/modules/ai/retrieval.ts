import { Injectable } from '@nestjs/common';
import type { ReportLifecycle, User, VerificationStatus } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import type { CitedReport } from './llm.provider';

/**
 * Retrieval layer (PROMPT 18) — the ONLY path by which platform data
 * reaches an AI answer. Every query here enforces the same access rules
 * as the public feed: PUBLIC visibility, published lifecycles, and the
 * diplomatic country fence for the requesting viewer. The assistant
 * therefore can never surface FOLLOWERS_ONLY/RESTRICTED intel, deleted
 * reports, or geo-fenced content — regardless of who asks.
 */
export interface GeoScope {
  kind: 'country' | 'adminArea' | 'locality' | 'global';
  name?: string;
  countryId?: string;
  adminAreaId?: string;
  localityId?: string;
}

export interface RetrieveOpts {
  from?: Date;
  to?: Date;
  categoryKey?: string;
  verification?: string[];         // e.g. ['DISPUTED'], ['VERIFIED','CORROBORATED']
  keywords?: string;
  reportIds?: string[];            // narrow to a known set (incident links)
  limit?: number;
}

export interface RetrievedSet {
  reports: CitedReport[];
  /** Counts over the FULL match set, not just the returned page. */
  total: number;
  verifiedCount: number;
  unverifiedCount: number;
  restricted: boolean; // geo-fenced scope
}

const LIFECYCLE = ['PUBLISHED', 'UPDATED', 'CORRECTED'] as const;

const SELECT = {
  publicRef: true,
  title: true,
  description: true,
  publishedAt: true,
  updatedAt: true,
  verificationStatus: true,
  category: { select: { key: true, label: true } },
  country: { select: { name: true } },
  adminArea: { select: { name: true } },
  locality: { select: { name: true } },
} as const;

@Injectable()
export class AiRetrievalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
  ) {}

  /** Place phrase → geo scope — same precedence as search: locality →
   *  admin area → country, then fuzzy prefix fallback. */
  async resolvePlace(term: string): Promise<GeoScope | null> {
    const t = term.trim();
    if (!t) return null;
    const [locality, area, country] = await Promise.all([
      this.prisma.locality.findFirst({
        where: { name: { equals: t, mode: 'insensitive' } },
        select: { id: true, adminAreaId: true, countryId: true, name: true },
      }),
      this.prisma.administrativeArea.findFirst({
        where: { name: { equals: t, mode: 'insensitive' } },
        select: { id: true, countryId: true, name: true },
      }),
      this.prisma.country.findFirst({
        where: { OR: [{ name: { equals: t, mode: 'insensitive' } }, { iso2: { equals: t, mode: 'insensitive' } }] },
        select: { id: true, name: true },
      }),
    ]);
    if (locality) return { kind: 'locality', name: locality.name, localityId: locality.id, adminAreaId: locality.adminAreaId ?? undefined, countryId: locality.countryId };
    if (area) return { kind: 'adminArea', name: area.name, adminAreaId: area.id, countryId: area.countryId };
    if (country) return { kind: 'country', name: country.name, countryId: country.id };

    const fuzzy = await this.prisma.locality.findFirst({
      where: { name: { startsWith: t, mode: 'insensitive' } },
      select: { id: true, adminAreaId: true, countryId: true, name: true },
    });
    if (fuzzy) return { kind: 'locality', name: fuzzy.name, localityId: fuzzy.id, adminAreaId: fuzzy.adminAreaId ?? undefined, countryId: fuzzy.countryId };
    return null;
  }

  /** Access-filtered report retrieval — the citation pool. */
  async reports(scope: GeoScope, opts: RetrieveOpts, viewer?: User | null): Promise<RetrievedSet> {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer ?? null);
    const scopeCountry = scope.countryId;
    if (scopeCountry && restricted.includes(scopeCountry)) {
      return { reports: [], total: 0, verifiedCount: 0, unverifiedCount: 0, restricted: true };
    }

    const where = {
      deletedAt: null,
      lifecycle: { in: [...LIFECYCLE] as ReportLifecycle[] },
      visibility: 'PUBLIC' as const,
      ...(scopeCountry ? { countryId: scopeCountry } : { countryId: restricted.length ? { notIn: restricted } : undefined }),
      ...(scope.adminAreaId ? { adminAreaId: scope.adminAreaId } : {}),
      ...(scope.localityId ? { localityId: scope.localityId } : {}),
      ...(opts.from ? { publishedAt: { gte: opts.from, ...(opts.to ? { lte: opts.to } : {}) } } : {}),
      ...(opts.categoryKey ? { category: { key: opts.categoryKey } } : {}),
      ...(opts.verification ? { verificationStatus: { in: opts.verification as VerificationStatus[] } } : {}),
      ...(opts.reportIds ? { id: { in: opts.reportIds } } : {}),
      ...(opts.keywords ? {
        OR: [
          { title: { contains: opts.keywords, mode: 'insensitive' as const } },
          { description: { contains: opts.keywords, mode: 'insensitive' as const } },
        ],
      } : {}),
    };

    const limit = opts.limit ?? 10;
    const [rows, counts] = await Promise.all([
      this.prisma.intelReport.findMany({
        where, select: SELECT, orderBy: { publishedAt: 'desc' }, take: limit,
      }),
      this.prisma.intelReport.groupBy({
        by: ['verificationStatus'], where, _count: { _all: true },
      }),
    ]);

    const statusOf = (s: string) => counts.find((c) => c.verificationStatus === s)?._count._all ?? 0;
    return {
      reports: rows.map((r) => ({
        ref: r.publicRef,
        title: r.title,
        at: r.publishedAt ?? r.updatedAt,
        verificationStatus: r.verificationStatus,
        category: r.category?.key ?? null,
        place: [r.locality?.name, r.adminArea?.name, r.country?.name].filter(Boolean).join(', ') || null,
        summary: r.description.slice(0, 280),
      })),
      total: counts.reduce((n, c) => n + c._count._all, 0),
      verifiedCount: statusOf('VERIFIED') + statusOf('CORROBORATED'),
      unverifiedCount: statusOf('UNVERIFIED'),
      restricted: false,
    };
  }

  /** Incident context — linked reports for "latest updates on this incident". */
  async incidentReports(incidentIdOrRef: string, viewer?: User | null) {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(incidentIdOrRef) },
      select: {
        id: true, publicRef: true, title: true, status: true, countryId: true,
        country: { select: { name: true } }, adminArea: { select: { name: true } },
      },
    });
    if (!incident) return null;
    const links = await this.prisma.incidentReport.findMany({
      where: { incidentId: incident.id }, select: { reportId: true },
    });
    const set = await this.reports(
      { kind: 'global' },
      { reportIds: links.map((l) => l.reportId), limit: 10 },
      viewer,
    );
    return { incident, set };
  }
}
