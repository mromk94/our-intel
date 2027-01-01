import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { GovernanceGateService } from './governance-gate.service';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
/** A transition is "stalled" when its deadline passed this long ago. */
const STALL_GRACE_MS = 5 * 60e3;
/** Participation spike heuristic — last hour carries this share of all ballots. */
const SPIKE_SHARE = 0.5;
const SPIKE_MIN_BALLOTS = 20;

/**
 * Operational monitoring — one live snapshot of governance health for the
 * Electoral Command surface. Everything is computed at read time from the
 * authoritative tables; nothing here mutates state.
 *
 * Sections map to the audit's watch list:
 *   elections      — phase distribution, active set, stalled transitions
 *   certification  — tallies awaiting decision + their age
 *   commissions    — expiries, caretakers without successors, recent endings
 *   integrity      — rate-limit trips, auto-cancels, overrides, vote spikes
 *   appeals        — open queue depth + oldest age
 *   complaints     — misconduct pipeline by status
 *   outbox         — delivery lag + dead letters
 *   audit          — governance audit volume (error-activity proxy)
 *   gate           — rollout flags actually in force
 */
@Injectable()
export class GovernanceMonitoringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gate: GovernanceGateService,
  ) {}

  async overview(now = new Date()) {
    const dayAgo = new Date(now.getTime() - DAY);
    const [elections, commissions, integrity, appeals, complaints, outbox, audit] =
      await Promise.all([
        this.elections(now), this.commissions(now, dayAgo), this.integrity(now, dayAgo),
        this.appeals(now), this.complaints(), this.outbox(now),
        this.prisma.auditLog.count({
          where: { action: { startsWith: 'governance.' }, createdAt: { gte: dayAgo } },
        }),
      ]);
    return {
      generatedAt: now.toISOString(),
      gate: { enabled: this.gate.enabled(), pilotCountries: await this.gate.pilotCountries() },
      elections, commissions, integrity, appeals, complaints, outbox,
      audit: { governanceActions24h: audit },
    };
  }

  // --------------------------------------------------------- elections

  private async elections(now: Date) {
    const [byStatus, active, challengesOpen] = await Promise.all([
      this.prisma.communityElection.groupBy({ by: ['status'], _count: true }),
      this.prisma.communityElection.findMany({
        where: { status: { in: ['SCHEDULED', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CHALLENGED'] } },
        select: {
          id: true, name: true, kind: true, status: true, level: true,
          countryId: true, adminAreaId: true, localityId: true,
          nominationsOpenAt: true, nominationsCloseAt: true,
          votingOpenAt: true, votingCloseAt: true, challengesCloseAt: true,
          publishedAt: true,
        },
        orderBy: { createdAt: 'asc' }, take: 100,
      }),
      this.prisma.electionChallenge.count({ where: { status: 'OPEN' } }),
    ]);

    // Stalled = past a scheduled transition beyond the grace window — the
    // signal a dead/blocked sweep produces before anything else breaks.
    const cutoff = new Date(now.getTime() - STALL_GRACE_MS);
    const stalled = active.flatMap((e) => {
      const dueAt =
        e.status === 'SCHEDULED' && e.publishedAt && e.nominationsOpenAt <= cutoff ? e.nominationsOpenAt :
        e.status === 'NOMINATIONS' && e.votingOpenAt <= cutoff ? e.votingOpenAt :
        e.status === 'VOTING' && e.votingCloseAt <= cutoff ? e.votingCloseAt : null;
      return dueAt ? [{ id: e.id, status: e.status, dueAt: dueAt.toISOString() }] : [];
    });

    const certification = active
      .filter((e) => e.status === 'TALLYING' || e.status === 'CHALLENGED')
      .map((e) => ({
        id: e.id, status: e.status, kind: e.kind,
        votingCloseAt: e.votingCloseAt.toISOString(),
        challengesCloseAt: e.challengesCloseAt?.toISOString() ?? null,
        awaitingHours: Math.round((now.getTime() - e.votingCloseAt.getTime()) / HOUR),
      }));

    return {
      byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count])),
      active,
      stalled,
      challengesOpen,
      certificationPending: certification,
    };
  }

  // -------------------------------------------------------- commissions

  private async commissions(now: Date, dayAgo: Date) {
    const [byStatus, expiring7d, expiring30d, caretakersNoFollowUp, ended24h] = await Promise.all([
      this.prisma.sheriffCommission.groupBy({ by: ['status'], _count: true }),
      this.prisma.sheriffCommission.count({
        where: { status: 'ACTIVE', termEndsAt: { gte: now, lte: new Date(now.getTime() + 7 * DAY) } },
      }),
      this.prisma.sheriffCommission.count({
        where: { status: 'ACTIVE', termEndsAt: { gte: now, lte: new Date(now.getTime() + 30 * DAY) } },
      }),
      this.prisma.sheriffCommission.count({
        where: { status: 'ACTIVE', isCaretaker: true, followUpElectionId: null },
      }),
      this.prisma.auditLog.count({
        where: { action: 'governance.commission_ended', createdAt: { gte: dayAgo } },
      }),
    ]);
    return {
      byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count])),
      expiringIn7d: expiring7d,
      expiringIn30d: expiring30d,
      caretakersWithoutSuccessor: caretakersNoFollowUp,
      endedLast24h: ended24h,
    };
  }

  // ---------------------------------------------------------- integrity

  private async integrity(now: Date, dayAgo: Date) {
    const hourAgo = new Date(now.getTime() - HOUR);
    const [rateLimitTrips, autoCancels, overrides, votingElections, recentBallots] = await Promise.all([
      this.prisma.auditLog.count({
        where: { action: 'governance.rate_limit_exceeded', createdAt: { gte: dayAgo } },
      }),
      this.prisma.auditLog.count({
        where: { action: 'governance.election_auto_cancelled', createdAt: { gte: dayAgo } },
      }),
      this.prisma.electionOverride.count({ where: { createdAt: { gte: dayAgo } } }),
      this.prisma.communityElection.findMany({
        where: { status: 'VOTING' }, select: { id: true },
      }),
      this.prisma.electionParticipation.groupBy({
        by: ['electionId'],
        where: { createdAt: { gte: hourAgo } },
        _count: true,
      }),
    ]);

    // Suspicious-activity flag: more than half an election's ballots landed
    // inside the last hour (with a meaningful floor) — a burst signal for
    // human review, never an automatic finding.
    const spikes: { electionId: string; ballotsLastHour: number; totalBallots: number }[] = [];
    const lastHour = new Map(recentBallots.map((r) => [r.electionId, r._count]));
    for (const e of votingElections) {
      const lh = lastHour.get(e.id) ?? 0;
      if (lh < SPIKE_MIN_BALLOTS) continue;
      const total = await this.prisma.electionParticipation.count({ where: { electionId: e.id } });
      if (lh / Math.max(total, 1) >= SPIKE_SHARE) {
        spikes.push({ electionId: e.id, ballotsLastHour: lh, totalBallots: total });
      }
    }

    return {
      rateLimitTrips24h: rateLimitTrips,
      autoCancelledElections24h: autoCancels,
      overridesLast24h: overrides,
      votingParticipationSpikes: spikes,
    };
  }

  // ------------------------------------------------------------- queues

  private async appeals(now: Date) {
    const [open, oldest] = await Promise.all([
      this.prisma.appeal.count({ where: { status: 'OPEN' } }),
      this.prisma.appeal.findFirst({
        where: { status: 'OPEN' }, orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
    ]);
    return {
      open,
      oldestOpenAgeHours: oldest
        ? Math.round((now.getTime() - oldest.createdAt.getTime()) / HOUR)
        : 0,
    };
  }

  private async complaints() {
    const byStatus = await this.prisma.sheriffComplaint.groupBy({
      by: ['status'], _count: true,
    });
    return { byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count])) };
  }

  // ------------------------------------------------------------- outbox

  private async outbox(now: Date) {
    const [pending, retrying, dead, oldest] = await Promise.all([
      this.prisma.outboxEvent.count({ where: { processedAt: null } }),
      this.prisma.outboxEvent.count({ where: { processedAt: null, attempts: { gt: 0, lt: 10 } } }),
      this.prisma.outboxEvent.count({ where: { processedAt: { not: null }, attempts: { gte: 10 } } }),
      this.prisma.outboxEvent.findFirst({
        where: { processedAt: null }, orderBy: { occurredAt: 'asc' },
        select: { occurredAt: true },
      }),
    ]);
    return {
      pending, retrying, deadLettered: dead,
      oldestPendingAgeMinutes: oldest
        ? Math.round((now.getTime() - oldest.occurredAt.getTime()) / 60e3)
        : 0,
    };
  }
}
