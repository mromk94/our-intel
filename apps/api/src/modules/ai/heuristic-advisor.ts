import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  AdvisorReport, AiAdvisor, DuplicateCandidate, EvidenceComparison,
  LocationConsistency, SuspiciousFlag, TextClassification,
} from './ai-advisor';

/** Subcategory keyword map — keyed by category key, values are
 *  subcategory key → trigger terms. Mirrors seeded intel_subcategories. */
const SUB_LEXICON: Record<string, Array<[string, string[]]>> = {
  elections: [
    ['voting', ['vote', 'voting', 'ballot', 'polling unit', 'accreditation']],
    ['results', ['result', 'collation', 'declared', 'announced winner']],
    ['irregularities', ['rigging', 'irregularit', 'vote buying', 'ballot snatch', 'intimidat']],
    ['campaign', ['campaign', 'rally', 'candidate', 'manifesto']],
  ],
  security: [
    ['crime', ['robber', 'theft', 'burglar', 'crime', 'assault']],
    ['threats', ['threat', 'kidnap', 'abduct', 'ransom']],
    ['military_movement', ['military', 'soldier', 'troop', 'convoy', 'checkpoint']],
    ['unrest', ['unrest', 'clash', 'riot', 'violence', 'gunmen', 'shooting']],
  ],
  emergency: [
    ['fire', ['fire', 'blaze', 'burning', 'inferno']],
    ['medical', ['medical', 'hospital', 'ambulance', 'injur', 'casualt']],
    ['rescue', ['rescue', 'trapped', 'collapsed building', 'evacuat']],
    ['accident', ['accident', 'crash', 'collision', 'derail']],
  ],
  weather: [
    ['storm', ['storm', 'wind', 'thunder', 'hail']],
    ['flood', ['flood', 'flooding', 'submerged', 'overflow']],
    ['heatwave', ['heatwave', 'heat', 'temperature']],
    ['wildfire', ['wildfire', 'bush fire', 'forest fire']],
  ],
  infrastructure: [
    ['power', ['power', 'electricity', 'blackout', 'grid', 'transformer']],
    ['water', ['water', 'pipe burst', 'water main', 'borehole']],
    ['telecom', ['telecom', 'network', 'fiber', 'internet', 'signal']],
    ['buildings', ['building', 'bridge', 'dam', 'structure']],
  ],
  traffic: [
    ['road_closure', ['road closure', 'closed', 'blocked road', 'diversion']],
    ['accident', ['accident', 'crash', 'pileup', 'collision']],
    ['transit_delay', ['transit', 'delay', 'gridlock', 'congestion']],
  ],
  public_activity: [
    ['protest', ['protest', 'demonstration', 'march', 'picketing']],
    ['gathering', ['gathering', 'crowd', 'assembly']],
    ['event', ['event', 'concert', 'festival', 'match']],
    ['celebration', ['celebration', 'parade', 'festival']],
  ],
  government: [
    ['policy', ['policy', 'decree', 'legislation', 'regulation', 'ban']],
    ['announcement', ['announcement', 'statement', 'briefing']],
    ['officials', ['governor', 'minister', 'official', 'president', 'senator']],
  ],
  business: [
    ['markets', ['market', 'trading', 'shares', 'naira', 'exchange rate']],
    ['fuel_prices', ['fuel', 'petrol', 'diesel', 'pump price']],
    ['strikes', ['strike', 'union', 'industrial action']],
  ],
  community: [
    ['aid', ['aid', 'relief', 'donation', 'support']],
    ['local_news', ['local news', 'community', 'neighborhood']],
    ['services', ['service', 'clinic', 'school', 'utility']],
  ],
  environment: [
    ['pollution', ['pollution', 'spill', 'toxic', 'emission', 'waste']],
    ['wildlife', ['wildlife', 'poaching', 'forest']],
    ['land_use', ['land use', 'deforestation', 'encroachment']],
  ],
};

/**
 * Development-grade heuristic advisor — real, deterministic signals that
 * a real ML engine can later replace behind the same interface. Every
 * method returns suggestions + evidence, never verdicts.
 */
@Injectable()
export class HeuristicAiAdvisor implements AiAdvisor {
  constructor(private readonly prisma: PrismaService) {}

  /** Same media hash or high trigram similarity on title+description. */
  async detectDuplicates(report: AdvisorReport): Promise<DuplicateCandidate[]> {
    const out: DuplicateCandidate[] = [];

    if (report.mediaHashes.length) {
      const rows = await this.prisma.$queryRaw<Array<{ report_id: string; public_ref: string }>>`
        SELECT DISTINCT m.report_id, r.public_ref FROM intel_media m
        JOIN intel_reports r ON r.id = m.report_id
        WHERE m.sha256 = ANY(${report.mediaHashes}::char(64)[])
          AND m.report_id <> ${report.id}::uuid AND r.deleted_at IS NULL
        LIMIT 5`;
      for (const row of rows) {
        out.push({ reportId: row.report_id, publicRef: row.public_ref, similarity: 1, reason: 'SAME_MEDIA_HASH' });
      }
    }

    const needle = `${report.title ?? ''} ${report.description}`.trim();
    if (needle.length >= 20) {
      const rows = await this.prisma.$queryRaw<Array<{ id: string; public_ref: string; sim: number }>>`
        SELECT r.id, r.public_ref,
               similarity(concat_ws(' ', r.title, r.description), ${needle}) AS sim
        FROM intel_reports r
        WHERE r.id <> ${report.id}::uuid AND r.deleted_at IS NULL
          AND r.lifecycle IN ('PUBLISHED','UPDATED','CORRECTED')
          AND similarity(concat_ws(' ', r.title, r.description), ${needle}) > 0.3
        ORDER BY sim DESC LIMIT 5`;
      for (const row of rows) {
        if (!out.some((d) => d.reportId === row.id)) {
          out.push({ reportId: row.id, publicRef: row.public_ref, similarity: Number(row.sim), reason: 'TEXT_SIMILARITY' });
        }
      }
    }
    return out.sort((a, b) => b.similarity - a.similarity).slice(0, 5);
  }

  /** Keyword → category suggestion — transparent, replaceable by a real classifier. */
  classifyText(report: AdvisorReport): TextClassification {
    const text = `${report.title ?? ''} ${report.description}`.toLowerCase();
    const LEXICON: Array<[string, string[]]> = [
      ['elections', ['election', 'vote', 'ballot', 'polling', 'candidate', 'result', 'incumbent']],
      ['security', ['armed', 'shooting', 'kidnap', 'attack', 'gunmen', 'robbery', 'assault', 'bomb', 'explosion', 'threat']],
      ['emergency', ['fire', 'collapse', 'flood', 'rescue', 'trapped', 'casualt', 'ambulance', 'evacuat']],
      ['weather', ['storm', 'rainfall', 'hurricane', 'heatwave', 'wind', 'temperature', 'drought']],
      ['infrastructure', ['power outage', 'blackout', 'water main', 'bridge', 'dam', 'grid', 'fiber cut']],
      ['traffic', ['gridlock', 'accident', 'crash', 'road closure', 'congestion', 'pileup', 'blocked road']],
      ['public_activity', ['protest', 'rally', 'march', 'demonstration', 'gathering', 'strike']],
      ['government', ['decree', 'ministry', 'ordinance', 'legislation', 'courthouse', 'agency', 'policy']],
      ['business', ['market', 'prices', 'shortage', 'fuel price', 'bank', 'currency', 'layoff']],
      ['environment', ['oil spill', 'pollution', 'toxic', 'waste', 'deforestation', 'emission']],
    ];
    let best: [string, string[]] | null = null;
    for (const [key, terms] of LEXICON) {
      const matched = terms.filter((t) => text.includes(t));
      if (matched.length && (!best || matched.length > best[1].length)) best = [key, matched];
    }
    if (!best) return { suggestedCategoryKey: null, suggestedSubcategoryKeys: [], confidence: 0, matchedTerms: [] };
    const subs = SUB_LEXICON[best[0]] ?? [];
    const matchedSubs = subs.filter(([, terms]) => terms.some((t) => text.includes(t))).map(([key]) => key);
    return {
      suggestedCategoryKey: best[0],
      suggestedSubcategoryKeys: matchedSubs,
      confidence: Math.min(0.3 + best[1].length * 0.15, 0.9),
      matchedTerms: best[1],
    };
  }

  /** sha256 comparison — same hash means same file, full stop. */
  async compareEvidence(report: AdvisorReport): Promise<EvidenceComparison[]> {
    const mediaSet = new Set(report.mediaHashes);
    const byHash = new Map<string, string>();
    for (const e of report.evidence) if (e.sha256) byHash.set(e.sha256, e.id);
    return report.evidence.map((e) => ({
      evidenceId: e.id,
      matchesMediaHash: !!e.sha256 && mediaSet.has(e.sha256),
      duplicateOfEvidenceId: e.sha256 ? (byHash.get(e.sha256) !== e.id ? byHash.get(e.sha256)! : null) : null,
    }));
  }

  /** Cheap, explainable suspicious-content heuristics. */
  flagSuspicious(report: AdvisorReport): SuspiciousFlag[] {
    const flags: SuspiciousFlag[] = [];
    const text = `${report.title ?? ''}\n${report.description}`;

    const urls = (text.match(/https?:\/\//g) ?? []).length;
    if (urls >= 3) flags.push({ code: 'HIGH_URL_DENSITY', detail: `${urls} links in the body`, severity: 'medium' });

    const letters = text.replace(/[^A-Za-z]/g, '');
    if (letters.length >= 40) {
      const caps = (text.match(/[A-Z]/g) ?? []).length / letters.length;
      if (caps > 0.6) flags.push({ code: 'EXCESSIVE_CAPITALIZATION', detail: `${Math.round(caps * 100)}% uppercase`, severity: 'low' });
    }

    const bangs = (text.match(/!/g) ?? []).length;
    if (bangs >= 6) flags.push({ code: 'EXCLAMATION_ABUSE', detail: `${bangs} exclamation marks`, severity: 'low' });

    if (new Set(report.mediaHashes).size < report.mediaHashes.length) {
      flags.push({ code: 'DUPLICATE_MEDIA', detail: 'same file hash attached more than once', severity: 'medium' });
    }

    const authored = report.author?.createdAt;
    if (authored && Date.now() - authored.getTime() < 24 * 3600 * 1000) {
      flags.push({ code: 'FRESH_ACCOUNT_BURST', detail: 'author account is less than 24h old', severity: 'medium' });
    }
    return flags;
  }

  /**
   * Is the report's claimed geography consistent with what we can infer —
   * does the author declare a different home country? Declared-country
   * mismatch is a signal, not a disqualifier (people report abroad).
   */
  async checkLocationConsistency(report: AdvisorReport): Promise<LocationConsistency> {
    if (!report.countryId) return { consistent: true, detail: 'no country asserted' };
    const declared = report.author?.declaredCountryId;
    if (!declared) return { consistent: true, detail: 'author has no declared country — nothing to compare' };
    if (declared === report.countryId) {
      return { consistent: true, detail: 'author declares residence in the report country' };
    }
    const [home, reportCountry] = await Promise.all([
      this.prisma.country.findUnique({ where: { id: declared }, select: { iso2: true } }),
      this.prisma.country.findUnique({ where: { id: report.countryId }, select: { iso2: true } }),
    ]);
    return {
      consistent: false,
      detail: `author declares ${home?.iso2 ?? 'unknown'} but reports from ${reportCountry?.iso2 ?? 'unknown'} — possible remote report, worth a look`,
    };
  }
}
