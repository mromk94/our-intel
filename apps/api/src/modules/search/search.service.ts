import { Injectable } from '@nestjs/common';
import type { IncidentStatus, User, VerificationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import type { CursorQueryDto } from '../../common/pagination/cursor';

export interface SearchQuery extends CursorQueryDto {
  q?: string;
  countryId?: string;
  adminAreaId?: string;
  localityId?: string;
  categoryId?: string;
  subcategoryId?: string;
  from?: string;
  to?: string;
  verification?: VerificationStatus;
  incidentStatus?: IncidentStatus;
}

interface ParsedQuery {
  /** Remaining free-text keywords after NL extraction. */
  keywords: string;
  /** Trailing "in <place>" phrase — resolved against the geography layer. */
  placeTerm?: string;
  /** Natural temporal phrase — 'today' | 'yesterday' | 'this week' | 'last 24 hours'. */
  temporal?: string;
  dateFrom?: Date;
  dateTo?: Date;
}

const PLACE_RE = /(?:^|\s)(?:in|around|near|at)\s+([a-zA-Z][a-zA-Z .'-]{1,60}?)\s*$/i;
const TEMPORAL: Array<[RegExp, (now: Date) => [Date, Date], string]> = [
  [/\btoday\b/i, (n) => [new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())), n], 'today'],
  [/\byesterday\b/i, (n) => {
    const end = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    return [new Date(end.getTime() - 86400_000), end];
  }, 'yesterday'],
  [/\bthis week\b/i, (n) => {
    const monday = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    return [monday, n];
  }, 'this week'],
  [/\blast 24\s?(h|hours?)\b/i, (n) => [new Date(n.getTime() - 86400_000), n], 'last 24 hours'],
];

/**
 * Search — keyword + structured filters + a light NL layer that extracts
 * geography ("flooding in Lagos") and time ("... today") and returns the
 * interpretation so the UI can show exactly what it understood.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
  ) {}

  /** Deterministic NL parse — no model, no guessing: explicit extraction. */
  parse(raw: string): ParsedQuery {
    let text = raw.trim();
    const out: ParsedQuery = { keywords: text };
    const now = new Date();

    for (const [re, range, label] of TEMPORAL) {
      if (re.test(text)) {
        const [from, to] = range(now);
        out.temporal = label;
        out.dateFrom = from;
        out.dateTo = to;
        text = text.replace(re, ' ');
        break;
      }
    }

    const place = PLACE_RE.exec(text);
    if (place) {
      out.placeTerm = place[1].trim();
      text = text.slice(0, place.index);
    }

    out.keywords = text.replace(/\s+/g, ' ').trim();
    return out;
  }

  /** Resolve a place phrase to concrete geo ids — locality → area → country. */
  private async resolvePlace(term: string) {
    const [locality, area, country] = await Promise.all([
      this.prisma.locality.findFirst({
        where: { name: { equals: term, mode: 'insensitive' } },
        select: { id: true, adminAreaId: true, countryId: true, name: true },
      }),
      this.prisma.administrativeArea.findFirst({
        where: { name: { equals: term, mode: 'insensitive' } },
        select: { id: true, countryId: true, name: true },
      }),
      this.prisma.country.findFirst({
        where: { OR: [
          { name: { equals: term, mode: 'insensitive' } },
          { iso2: { equals: term, mode: 'insensitive' } },
        ] },
        select: { id: true, name: true },
      }),
    ]);
    if (locality) return { kind: 'locality' as const, name: locality.name, localityId: locality.id, adminAreaId: locality.adminAreaId ?? undefined, countryId: locality.countryId };
    if (area) return { kind: 'adminArea' as const, name: area.name, adminAreaId: area.id, countryId: area.countryId };
    if (country) return { kind: 'country' as const, name: country.name, countryId: country.id };
    // fuzzy fallback — startsWith, then contains
    const fuzzy = await this.prisma.locality.findFirst({
      where: { name: { startsWith: term, mode: 'insensitive' } },
      select: { id: true, adminAreaId: true, countryId: true, name: true },
    }) ?? await this.prisma.administrativeArea.findFirst({
      where: { name: { startsWith: term, mode: 'insensitive' } },
      select: { id: true, countryId: true, name: true },
    });
    if (fuzzy) {
      return 'countryId' in fuzzy && 'adminAreaId' in fuzzy
        ? { kind: 'locality' as const, name: fuzzy.name, localityId: fuzzy.id, adminAreaId: (fuzzy as { adminAreaId?: string }).adminAreaId, countryId: fuzzy.countryId }
        : { kind: 'adminArea' as const, name: fuzzy.name, adminAreaId: fuzzy.id, countryId: fuzzy.countryId };
    }
    return null;
  }

  async run(q: SearchQuery, viewer?: User | null) {
    const parsed = q.q ? this.parse(q.q) : ({ keywords: '' } as ParsedQuery);
    const place = parsed.placeTerm ? await this.resolvePlace(parsed.placeTerm) : null;

    // Explicit filters win; NL-derived geo fills in what's missing.
    const countryId = q.countryId ?? (place?.kind === 'country' ? place.countryId : place?.countryId);
    const adminAreaId = q.adminAreaId ?? (place?.kind !== 'country' ? place?.adminAreaId : undefined);
    const localityId = q.localityId ?? place?.localityId;
    const from = q.from ? new Date(q.from) : parsed.dateFrom;
    const to = q.to ? new Date(q.to) : parsed.dateTo;

    const keywords = parsed.keywords;
    const restricted = await this.diplomatic.restrictedCountryIds(viewer ?? null);
    if (countryId && restricted.includes(countryId)) {
      // Viewer has no access to that country's reports at all.
      return {
        parsed: {
          keywords, placeTerm: parsed.placeTerm,
          resolvedPlace: place ? { kind: place.kind, name: place.name } : null,
          temporal: parsed.temporal, filters: {},
        },
        reports: [], people: [], places: [],
      };
    }

    const [reports, users, places] = await Promise.all([
      this.prisma.intelReport.findMany({
        where: {
          deletedAt: null,
          visibility: 'PUBLIC',
          lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
          ...(restricted.length ? { countryId: { notIn: restricted } } : {}),
          ...(countryId ? { countryId } : {}),
          ...(adminAreaId ? { adminAreaId } : {}),
          ...(localityId ? { localityId } : {}),
          ...(q.categoryId ? { categoryId: q.categoryId } : {}),
          ...(q.subcategoryId ? { subcategoryId: q.subcategoryId } : {}),
          ...(q.verification ? { verificationStatus: q.verification } : {}),
          ...(q.incidentStatus ? { incidentStatus: q.incidentStatus } : {}),
          ...(from || to ? { publishedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
          ...(keywords ? {
            OR: [
              { title: { contains: keywords, mode: 'insensitive' as const } },
              { description: { contains: keywords, mode: 'insensitive' as const } },
              { publicRef: { contains: keywords, mode: 'insensitive' as const } },
            ],
          } : {}),
        },
        select: {
          id: true, publicRef: true, title: true, description: true,
          verificationStatus: true, incidentStatus: true,
          publishedAt: true, createdAt: true,
          category: { select: { key: true, label: true } },
          country: { select: { iso2: true, name: true } },
          adminArea: { select: { id: true, name: true } },
          locality: { select: { id: true, name: true } },
          author: { select: { handle: true } },
          anonymousDisplay: true,
          _count: { select: { confirmations: true, comments: true } },
        },
        take: q.limit ?? 20,
        orderBy: { publishedAt: 'desc' },
      }),
      keywords ? this.prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          OR: [
            { handle: { contains: keywords, mode: 'insensitive' } },
            { profile: { displayName: { contains: keywords, mode: 'insensitive' } } },
          ],
        },
        select: {
          handle: true,
          profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
          // Public civic standing — the same emblem fields profile heroes show.
          reputationAccount: {
            select: { rank: { select: { key: true, name: true, icon: true, accent: true } } },
          },
        },
        take: 10,
      }) : Promise.resolve([]),
      keywords || parsed.placeTerm ? this.prisma.locality.findMany({
        where: { name: { contains: parsed.placeTerm ?? keywords, mode: 'insensitive' } },
        select: {
          id: true, name: true, kind: true,
          adminArea: { select: { name: true } },
          country: { select: { iso2: true, name: true } },
        },
        take: 10,
      }) : Promise.resolve([]),
    ]);

    return {
      parsed: {
        keywords,
        placeTerm: parsed.placeTerm,
        resolvedPlace: place ? { kind: place.kind, name: place.name } : null,
        temporal: parsed.temporal,
        filters: {
          countryId, adminAreaId, localityId,
          categoryId: q.categoryId, subcategoryId: q.subcategoryId,
          from, to,
          verification: q.verification, incidentStatus: q.incidentStatus,
        },
      },
      reports: reports.map((r) => {
        const { anonymousDisplay, ...rest } = r;
        return anonymousDisplay ? { ...rest, author: null } : rest;
      }),
      people: users,
      places,
    };
  }
}
