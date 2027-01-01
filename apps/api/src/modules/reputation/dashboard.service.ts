/**
 * Civic Contribution Dashboard — the member's working view of their
 * participation: standing, progress, recent activity and history.
 *
 * Doctrine:
 *  - Real data only: every figure comes from the ledgers/projections
 *    built by earlier prompts — no fabricated demonstration metrics.
 *  - Progress copy is informative, never imperative: the API reports
 *    what stands between the member and the next tier; it never urges
 *    volume for its own sake.
 *  - The payload carries no confidential moderation or anti-fraud
 *    detail — caps and flags stay internal.
 */
import { Injectable } from '@nestjs/common';
import type {
  CivicContribution,
  ContributionType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BadgesService } from './badges.service';
import { ChampionsService } from './champions.service';
import { RanksService, type CriterionResult } from './ranks.service';

/** Plain-language activity labels — honest, non-inflationary copy. */
const ACTIVITY_LABEL: Record<ContributionType, string> = {
  REPORT_SUBMITTED: 'Qualifying report submitted',
  REPORT_VALIDATED: 'Report independently validated',
  REPORT_CORROBORATED: 'Report independently corroborated',
  REPORT_CONFIRMED_USEFUL: 'Report confirmed useful',
  VALIDATION_CONFIRMED: 'Validation confirmed accurate',
  CORRECTION_ACCEPTED: 'Correction accepted',
  COMMUNITY_CONTRIBUTION: 'Community contribution',
  CIVIC_MISSION_COMPLETED: 'Civic mission approved',
  COMMUNITY_MILESTONE: 'Community milestone reached',
};

/** What an unmet criterion asks for — guidance, not a quota. */
const CRITERION_GUIDANCE: Record<string, string> = {
  minPoints: 'Keep contributing verified work',
  minQualifyingReports: 'File qualifying reports when you genuinely observe something',
  minValidated: 'Earned when your reports pass independent validation',
  minTrust: 'Build your trust classification through consistent accuracy',
  minAccountDays: 'Comes with time as a member',
  minDistinctTypes: 'Broaden the kinds of contribution you make',
  minCorroborations: 'Earned when others corroborate your reports',
  minCorrections: 'Accepted corrections count toward this',
  minStreak: 'Contribute on consecutive days',
};

export interface EnrichedContribution {
  id: string;
  activity: string;
  type: ContributionType;
  points: number;
  outcome: string;
  date: Date;
  jurisdiction: string | null;
  explanation: string;
  reversed: boolean;
}

type ContributionRow = CivicContribution & {
  country: { iso2: string; name: string } | null;
  adminArea: { name: string } | null;
  locality: { name: string } | null;
};

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ranks: RanksService,
    private readonly badges: BadgesService,
    private readonly champions: ChampionsService,
  ) {}

  /** Contribution history — enriched rows for the dashboard + history API. */
  async history(userId: string, limit = 50): Promise<EnrichedContribution[]> {
    const rows = (await this.prisma.civicContribution.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      include: {
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
      },
    })) as ContributionRow[];
    return rows.map((r) => this.enrich(r));
  }

  /** The full dashboard aggregate — real backend data only. */
  async dashboard(userId: string) {
    const account = await this.prisma.reputationAccount.upsert({
      where: { userId }, create: { userId }, update: {},
      include: { rank: true },
    });

    const [evaluation, badgeShelf, distinctions, entries, validationsMade, historyRows] =
      await Promise.all([
        this.ranks.evaluate(userId),
        this.badges.mine(userId),
        this.champions.mine(userId),
        this.prisma.leaderboardEntry.findMany({
          where: { userId, category: 'OVERALL' },
          orderBy: { windowStart: 'desc' },
          take: 60,
        }),
        this.prisma.intelConfirmation.count({ where: { userId } }),
        this.history(userId, 30),
      ]);

    // --- progress to next rank -----------------------------------------
    // The lowest-position rank the member does not yet satisfy.
    const currentPos = account.rank?.position ?? 0;
    const next = evaluation.breakdown
      .filter((b) => b.position > currentPos && !b.eligible)
      .sort((a, b) => a.position - b.position)[0] ?? null;
    const nextRank = next
      ? (await this.prisma.civicRank.findFirst({ where: { key: next.rankKey } }))!
      : null;
    const met = next?.checks.filter((c) => c.met).length ?? 0;
    const total = next?.checks.length ?? 0;
    const nextSteps = (next?.checks ?? [])
      .filter((c) => !c.met)
      .map((c) => ({
        criterion: c.criterion,
        required: c.required,
        actual: c.actual,
        guidance: CRITERION_GUIDANCE[c.criterion] ?? 'Keep contributing',
      }));

    // --- available badges -----------------------------------------------
    // Public badges the member doesn't hold — each with its own progress.
    const held = new Set(badgeShelf.map((b) => b.badge.key));
    const catalogue = await this.badges.catalogue(true);
    const available = await Promise.all(
      catalogue
        .filter((b) => !held.has(b.key))
        .map(async (b) => {
          const preview = await this.badges.preview(userId, b.key).catch(() => null);
          return {
            key: b.key, name: b.name, category: b.category,
            description: b.description, artwork: b.artwork,
            checks: preview?.checks ?? [],
          };
        }),
    );

    // --- positions --------------------------------------------------------
    const latestOf = (scope: 'LOCALITY' | 'ADMIN_AREA' | 'COUNTRY' | 'GLOBAL') =>
      entries.find((e) => e.scope === scope) ?? null;
    const position = (e: (typeof entries)[number] | null) =>
      e ? { rank: e.rank, period: e.period, windowStart: e.windowStart } : null;

    return {
      member: { isNew: account.lifetimeEarned === 0 && historyRows.length === 0 },
      rank: account.rank
        ? {
            key: account.rank.key, name: account.rank.name,
            position: account.rank.position, accent: account.rank.accent,
            icon: account.rank.icon, since: account.rankSince,
          }
        : null,
      points: { available: account.availablePoints, lifetime: account.lifetimeEarned },
      trust: {
        label: account.trustLabel ?? 'New Record',
        provisional: account.trustProvisional,
      },
      positions: {
        local: position(latestOf('LOCALITY')) ?? position(latestOf('ADMIN_AREA')),
        national: position(latestOf('COUNTRY')),
        global: position(latestOf('GLOBAL')),
        optedOut: account.leaderboardOptOut,
      },
      validation: {
        made: validationsMade,
        confirmedAccurate: account.confirmedValidations,
      },
      progress: nextRank && next
        ? {
            nextRank: { key: nextRank.key, name: nextRank.name, position: nextRank.position },
            met, total,
            checks: next.checks,
            nextSteps,
          }
        : { nextRank: null, met: 0, total: 0, checks: [] as CriterionResult[], nextSteps: [] },
      badges: {
        held: badgeShelf,
        available,
      },
      distinctions: {
        active: distinctions.filter((d) => d.status === 'ACTIVE' || d.status === 'UPCOMING'),
      },
      activity: historyRows.slice(0, 5),
      history: historyRows,
    };
  }

  /** One contribution row → dashboard history shape. */
  private enrich(r: ContributionRow): EnrichedContribution {
    const meta = (r.metadata ?? {}) as Record<string, unknown>;
    const place = [r.locality?.name ?? r.adminArea?.name, r.country?.name]
      .filter(Boolean).join(', ') || null;
    const reversed = r.status === 'VOIDED' || r.quality === 'REVERSED';
    const capNote = typeof meta.capNote === 'string' ? meta.capNote : null;

    let outcome: string;
    let explanation: string;
    if (reversed) {
      outcome = 'Reversed';
      explanation = 'This reward was reversed — see your point ledger for the compensating entry.';
    } else if (r.awardedPoints > 0) {
      outcome = 'Awarded';
      explanation = `${ACTIVITY_LABEL[r.contributionType]} — rule priced this at ${r.basePoints} IP (ruleset ${r.ruleVersion}).`;
    } else if (capNote === 'daily_cap') {
      outcome = 'No points — daily limit';
      explanation = 'You reached the configured daily limit for this contribution type.';
    } else if (capNote === 'source_cap') {
      outcome = 'No points — source limit';
      explanation = 'This milestone was already rewarded once for this source.';
    } else {
      outcome = 'No points';
      explanation = 'This activity did not meet the configured reward conditions.';
    }

    return {
      id: r.id,
      activity: ACTIVITY_LABEL[r.contributionType] ?? r.contributionType,
      type: r.contributionType,
      points: r.awardedPoints,
      outcome,
      date: r.createdAt,
      jurisdiction: place,
      explanation,
      reversed,
    };
  }
}
