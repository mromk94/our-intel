import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { CommunityElection, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountabilityService } from './accountability.service';
import { ElectionsService } from './elections.service';
import { GovernanceGateService } from './governance-gate.service';

/**
 * Governance sweep — the same setInterval tick pattern as the outbox
 * relay. Advances due elections through their lifecycle inside
 * transactions (guarded by expected-status updateMany so concurrent
 * ticks can't double-transition), freezes tallies at voting close, and
 * expires commissions at term end. Every transition writes an audit row
 * and fans out GOVERNANCE notifications.
 */
const TICK_MS = 30_000;

@Injectable()
export class GovernanceSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(GovernanceSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly elections: ElectionsService,
    private readonly accountability: AccountabilityService,
    private readonly gate: GovernanceGateService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (!this.gate.enabled()) return; // master switch off — no transitions at all
    if (this.running) return; // single-flight — a slow tick never overlaps
    this.running = true;
    try {
      await this.advanceElections(now);
      await this.expireCommissions(now);
      await this.warnCaretakerFollowUps(now);
      await this.accountability.lapseDuePetitions(now);
    } catch (e) {
      this.log.error(`sweep tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async advanceElections(now: Date) {
    // SCHEDULED → NOMINATIONS at nominationsOpenAt — published drafts only;
    // unpublished elections sit in draft until electoral announces them.
    const toOpen = await this.dueElections('SCHEDULED', {
      nominationsOpenAt: { lte: now }, publishedAt: { not: null },
    });
    for (const e of toOpen) {
      await this.transition(e, 'SCHEDULED', 'NOMINATIONS', 'governance.nominations_opened',
        'Nominations open', 'Nominations are open for your community\'s sheriff election.');
    }

    // NOMINATIONS → VOTING at votingOpenAt — requires ≥1 ACCEPTED
    // candidacy, otherwise the election auto-cancels. Recall elections
    // have no candidacies by design — they always advance to voting.
    const toVote = await this.dueElections('NOMINATIONS', { votingOpenAt: { lte: now } });
    for (const e of toVote) {
      const accepted = e.kind === 'RECALL' ? 1 : await this.prisma.electionCandidacy.count({
        where: { electionId: e.id, status: 'ACCEPTED' },
      });
      if (accepted === 0) {
        await this.transition(e, 'NOMINATIONS', 'CANCELLED', 'governance.election_auto_cancelled',
          'Election cancelled', 'The sheriff election was cancelled — no accepted candidacies.',
          { reason: 'no_accepted_candidacies' });
      } else {
        await this.transition(e, 'NOMINATIONS', 'VOTING', 'governance.voting_opened',
          'Voting open', 'Voting is open in your community\'s sheriff election.');
      }
    }

    // VOTING → TALLYING at votingCloseAt — freeze the structured,
    // tamper-evident tally (version + counts + turnout + digest).
    const toTally = await this.dueElections('VOTING', { votingCloseAt: { lte: now } });
    for (const e of toTally) {
      const tally = await this.elections.computeTally(e);
      const moved = await this.prisma.communityElection.updateMany({
        where: { id: e.id, status: 'VOTING' },
        data: { status: 'TALLYING', tallySnapshot: tally as unknown as Prisma.InputJsonValue },
      });
      if (moved.count === 0) continue; // another tick won the race
      await this.audit(null, 'governance.tally_frozen', e.id, {
        version: tally.version, turnout: tally.turnout, digest: tally.digest,
      });
      await this.emit(e, 'governance.voting_closed', {
        audience: 'followers',
        title: 'Voting closed',
        body: 'Voting closed in your community\'s sheriff election — the tally is frozen pending certification.',
      });
      await this.notifyElectoralAdmins(
        e.id,
        'Election ready for certification',
        `Voting closed in a sheriff election — ${tally.turnout} ballots tallied (digest ${tally.digest.slice(0, 12)}…), awaiting certification.`,
        `gov:tally:${e.id}`,
      );
    }
  }

  private async expireCommissions(now: Date) {
    const due = await this.prisma.sheriffCommission.findMany({
      where: { status: 'ACTIVE', termEndsAt: { lte: now } },
      take: 200,
    });
    for (const c of due) {
      const moved = await this.prisma.sheriffCommission.updateMany({
        where: { id: c.id, status: 'ACTIVE' },
        data: { status: 'EXPIRED' },
      });
      if (moved.count === 0) continue;
      await this.audit(null, 'governance.commission_expired', c.id, { userId: c.userId });
      // The end ritual — holder notified, cases handed back, succession fired.
      await this.elections.finishCommissionEnd(null, c, 'EXPIRED', {});
    }
  }

  /**
   * Caretaker follow-up enforcement — a caretaker nearing term end with
   * no linked successor election pings every electoral admin (once —
   * the dedupe key makes it a single constitutional alarm, not a nag).
   */
  private async warnCaretakerFollowUps(now: Date) {
    const warnDays = await this.configInt('governance.caretakerFollowUpWarnDays', 14);
    const deadline = new Date(now.getTime() + warnDays * 86400e3);
    const due = await this.prisma.sheriffCommission.findMany({
      where: {
        isCaretaker: true, status: 'ACTIVE',
        followUpElectionId: null, termEndsAt: { lte: deadline },
      },
      select: { id: true, level: true, termEndsAt: true },
      take: 100,
    });
    for (const c of due) {
      await this.notifyElectoralAdmins(
        c.id,
        'Caretaker needs a successor election',
        `A caretaker commission (${c.level.toLowerCase().replace('_', ' ')}) expires ${c.termEndsAt.toDateString()} with no successor election scheduled.`,
        `gov:caretaker-followup:${c.id}`,
      );
    }
  }

  private async configInt(key: string, fallback: number): Promise<number> {
    const row = await this.prisma.platformConfig.findUnique({ where: { key } });
    const v = typeof row?.value === 'number' ? row.value : Number(row?.value);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  }

  private async dueElections(status: string, timeFilter: Prisma.CommunityElectionWhereInput) {
    return this.prisma.communityElection.findMany({
      where: { status: status as CommunityElection['status'], ...timeFilter },
      take: 100,
    });
  }

  /**
   * Status-guarded transition + audit + follower fan-out. updateMany
   * returns 0 when a concurrent tick already moved the row — the whole
   * sweep is idempotent.
   */
  private async transition(
    e: CommunityElection, from: string, to: string,
    auditAction: string, title: string, body: string,
    extraMeta: Prisma.InputJsonValue = {},
  ) {
    const moved = await this.prisma.communityElection.updateMany({
      where: { id: e.id, status: from as CommunityElection['status'] },
      data: { status: to as CommunityElection['status'] },
    });
    if (moved.count === 0) return;
    await this.audit(null, auditAction, e.id, { from, to, ...(extraMeta as object) });
    await this.emit(e, auditAction, {
      audience: 'followers', title, body,
      key: `gov:${auditAction}`,
    });
  }

  private async notifyElectoralAdmins(subjectId: string, title: string, body: string, dedupeKey: string) {
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'GOVERNANCE', aggregateId: subjectId,
        eventType: 'governance.admin_alarm',
        payload: { audience: 'electoral_admins', title, body, key: dedupeKey, targetType: 'ELECTION', targetId: subjectId },
      },
    }).catch(() => undefined);
  }

  private async emit(e: CommunityElection, eventType: string, payload: Record<string, unknown>) {
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'GOVERNANCE', aggregateId: e.id, eventType,
        payload: {
          node: { countryId: e.countryId, adminAreaId: e.adminAreaId, localityId: e.localityId },
          targetType: 'ELECTION', targetId: e.id,
          ...payload,
        } as Prisma.InputJsonValue,
      },
    }).catch(() => undefined);
  }

  private async audit(actorId: string | null, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    await this.prisma.auditLog.create({
      data: { actorId, action, targetType: 'ELECTION', targetId, metadata },
    });
  }
}
