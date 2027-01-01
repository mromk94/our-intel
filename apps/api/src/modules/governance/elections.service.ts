import {
  BadRequestException, ConflictException, ForbiddenException,
  Injectable, NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type {
  ChallengeKind, CommissionStatus, CommunityElection, ElectionStatus,
  JurisdictionLevel, SheriffCommission, User, UserRole,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ELECTORAL } from '../../common/auth/staff-roles';
import { GovernanceGateService } from './governance-gate.service';
import { GovernanceService, type Jurisdiction } from './governance.service';
import { hasGovernancePermission, type GovernancePermission } from './governance.policy';

/** The acting staff member — every electoral op re-checks its permission. */
export interface ElectoralActor {
  id: string;
  role: UserRole;
}

export interface GeoNode {
  level: JurisdictionLevel;
  countryId: string;
  adminAreaId?: string | null;
  localityId?: string | null;
}

/** Per-election eligibility overrides — never looser than the global floor. */
export interface EligibilityRules {
  minAccountAgeDays?: number;
  requireVerifiedResidency?: boolean;
  /** voterRules: the election's administrator may vote in it (default: recused). */
  allowCreatorVote?: boolean;
  /** candidateRules: a candidate may vote for themself (default: recused). */
  allowSelfVote?: boolean;
}

export interface ScheduleInput extends GeoNode {
  seats?: number;
  nominationsOpenAt: Date;
  nominationsCloseAt: Date;
  votingOpenAt: Date;
  votingCloseAt: Date;
  name?: string;
  description?: string;
  votingMethod?: 'PLURALITY' | 'APPROVAL';
  minParticipation?: number;
  tieBreak?: 'EARLIEST_CANDIDACY' | 'OLDEST_ACCOUNT';
  termDays?: number;
  challengeWindowHours?: number;
  voterRules?: EligibilityRules;
  candidateRules?: EligibilityRules;
}

/** Config an electoral admin may amend while the election is still SCHEDULED. */
const AMENDABLE_KEYS = [
  'name', 'description', 'seats', 'votingMethod', 'minParticipation', 'tieBreak',
  'termDays', 'challengeWindowHours', 'voterRules', 'candidateRules',
  'nominationsOpenAt', 'nominationsCloseAt', 'votingOpenAt', 'votingCloseAt',
] as const;

const DEFAULT_MIN_ACCOUNT_AGE_DAYS = 30;
const DEFAULT_SHERIFF_TERM_DAYS = 90;
const DAY_MS = 864e5;
const NOTIFY_FANOUT_CAP = 500;

/**
 * Tally calculation version — preserved inside every frozen snapshot.
 * Bump whenever the counting rules change so an old snapshot can never
 * be mistaken for a recount under different rules.
 */
export const TALLY_VERSION = 'plurality-1.0';

/** The structured, tamper-evident tally frozen at voting close. */
export interface TallySnapshot {
  version: string;
  counts: Record<string, number>;
  turnout: number;
  computedAt: string;
  /** sha256 over the canonical tally — recount drift breaks this. */
  digest: string;
}

const CANDIDATE_PUBLIC = {
  id: true, status: true, statement: true, createdAt: true,
  user: {
    select: {
      handle: true,
      profile: { select: { displayName: true, avatarUrl: true } },
    },
  },
} satisfies Prisma.ElectionCandidacySelect;

@Injectable()
export class ElectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly governance: GovernanceService,
    private readonly gate: GovernanceGateService,
  ) {}

  // ------------------------------------------------- authority gates

  /**
   * Service-level permission check — @Roles(ELECTORAL) covers the route;
   * this is the granular per-action check so no op assumes the whole
   * electoral mandate (separation of duties).
   */
  private requirePerm(actor: ElectoralActor, perm: GovernancePermission) {
    if (!hasGovernancePermission(actor.role, 0, perm)) {
      throw new ForbiddenException(`Requires governance permission: ${perm}`);
    }
  }

  /**
   * Second-reviewer rule — when `governance.secondReviewer.required` is on,
   * sensitive operations need a countersignature from a DIFFERENT
   * electoral-tier admin who also isn't the election's own manager.
   * `excludeIds` carries the election's createdById so the person who ran
   * an election can never review its result.
   */
  private async assertSecondReviewer(
    actor: ElectoralActor,
    reviewerId: string | undefined,
    excludeIds: string[] = [],
  ): Promise<void> {
    const required = await this.configBool('governance.secondReviewer.required', false);
    if (!required) return;
    if (!reviewerId || reviewerId === actor.id) {
      throw new ForbiddenException('This operation requires a second electoral reviewer');
    }
    if (excludeIds.includes(reviewerId)) {
      throw new ForbiddenException('The reviewer must be independent of the election manager');
    }
    const rev = await this.prisma.user.findUnique({
      where: { id: reviewerId },
      select: { role: true, status: true },
    });
    if (!rev || rev.status !== 'ACTIVE' ||
        (rev.role !== 'SUPER_ADMIN' && !ELECTORAL.includes(rev.role))) {
      throw new ForbiddenException('The reviewer must hold electoral-tier authority');
    }
  }

  // ------------------------------------------------------------- reads

  async list(query: {
    countryId?: string; adminAreaId?: string; localityId?: string;
    status?: ElectionStatus; take?: number; cursor?: string;
  }) {
    const take = Math.min(query.take ?? 20, 50);
    const items = await this.prisma.communityElection.findMany({
      where: {
        ...(query.countryId ? { countryId: query.countryId } : {}),
        ...(query.adminAreaId ? { adminAreaId: query.adminAreaId } : {}),
        ...(query.localityId ? { localityId: query.localityId } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        country: { select: { name: true, iso2: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
      },
    });
    const nextCursor = items.length > take ? items[take - 1].id : null;
    return { items: items.slice(0, take).map((e) => this.publicElection(e)), nextCursor };
  }

  /** Public election detail — candidacies + aggregate counts; voter data never leaves. */
  async get(id: string, viewerId?: string) {
    const election = await this.prisma.communityElection.findUnique({
      where: { id },
      include: {
        country: { select: { name: true, iso2: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
        candidacies: { orderBy: { createdAt: 'asc' }, select: CANDIDATE_PUBLIC },
      },
    });
    if (!election) throw new NotFoundException('Election not found');

    // Counts are only meaningful (and only exposed) once voting has closed —
    // the frozen snapshot is the source of truth; a live recount covers
    // certified elections whose snapshot predates the column.
    const counts = await this.tallyCounts(election);
    const tallied = election.status !== 'SCHEDULED' && election.status !== 'NOMINATIONS' && election.status !== 'VOTING';

    let viewer: { hasVoted: boolean; candidacyId: string | null } | null = null;
    if (viewerId) {
      const [participation, candidacy] = await Promise.all([
        this.prisma.electionParticipation.findFirst({
          where: { electionId: id, voterId: viewerId }, select: { id: true },
        }),
        this.prisma.electionCandidacy.findUnique({
          where: { electionId_userId: { electionId: id, userId: viewerId } },
          select: { id: true },
        }),
      ]);
      viewer = { hasVoted: !!participation, candidacyId: candidacy?.id ?? null };
    }

    // Recall elections carry petition context + choice tallies instead of
    // a candidate field — the "candidacies" list stays empty by design.
    let recall: {
      petitionRef: string; commissionRef: string | null; sheriffHandle: string;
      choices: { RECALL: number; RETAIN: number } | null;
    } | null = null;
    if (election.kind === 'RECALL' && election.recallPetitionId) {
      const petition = await this.prisma.recallPetition.findUnique({
        where: { id: election.recallPetitionId },
        include: {
          commission: {
            select: {
              commissionRef: true,
              user: { select: { handle: true, profile: { select: { displayName: true } } } },
            },
          },
        },
      });
      if (petition) {
        recall = {
          petitionRef: petition.petitionRef,
          commissionRef: petition.commission.commissionRef,
          sheriffHandle: petition.commission.user.handle,
          choices: tallied
            ? { RECALL: counts['RECALL'] ?? 0, RETAIN: counts['RETAIN'] ?? 0 }
            : null,
        };
      }
    }

    return {
      ...this.publicElection(election),
      candidacies: election.candidacies.map((c) => ({
        ...c,
        // Ballot counts surface only after the tally is frozen.
        ballots: tallied ? (counts[c.id] ?? 0) : null,
      })),
      totalBallots: tallied ? Object.values(counts).reduce((a, b) => a + b, 0) : null,
      recall,
      viewer,
    };
  }

  /** Commissions + open elections on a geo node — the public jurisdiction view. */
  async jurisdictions(node: { countryId?: string; adminAreaId?: string; localityId?: string }) {
    const where = {
      ...(node.countryId ? { countryId: node.countryId } : {}),
      ...(node.adminAreaId ? { adminAreaId: node.adminAreaId } : {}),
      ...(node.localityId ? { localityId: node.localityId } : {}),
    };
    const now = new Date();
    const [commissions, elections, results, petitions, announcements] = await Promise.all([
      this.prisma.sheriffCommission.findMany({
        where: { ...where, status: 'ACTIVE', termEndsAt: { gt: now } },
        include: {
          user: {
            select: {
              id: true, handle: true,
              profile: { select: { displayName: true, avatarUrl: true } },
            },
          },
        },
        orderBy: { termStartAt: 'desc' },
        take: 50,
      }),
      this.prisma.communityElection.findMany({
        where: { ...where, status: { in: ['SCHEDULED', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CHALLENGED'] } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          // Public candidate information — accepted candidacies only.
          candidacies: {
            where: { status: 'ACCEPTED' },
            select: {
              statement: true,
              user: { select: { handle: true, profile: { select: { displayName: true } } } },
            },
          },
        },
      }),
      this.prisma.communityElection.findMany({
        where: { ...where, status: 'CERTIFIED' },
        orderBy: { certifiedAt: 'desc' },
        take: 12,
        include: {
          commissions: {
            select: {
              commissionRef: true,
              user: { select: { id: true, handle: true, profile: { select: { displayName: true } } } },
            },
          },
          recallPetition: {
            select: {
              petitionRef: true, reason: true,
              commission: { select: { commissionRef: true, user: { select: { handle: true } } } },
            },
          },
        },
      }),
      this.prisma.recallPetition.findMany({
        where: { ...where, status: { in: ['COLLECTING', 'QUALIFIED'] } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          _count: { select: { signatures: true } },
          commission: {
            select: {
              commissionRef: true, level: true,
              user: { select: { handle: true } },
            },
          },
          election: { select: { id: true, status: true } },
        },
      }),
      // Sheriff notices live on the commission's node — announcements from
      // wider nodes cover narrower scopes, so a locality sees its own,
      // its area's, and its country's notices. Always labelled sheriff.
      // Requires a concrete node — a bare query returns no announcements.
      !node.countryId ? Promise.resolve([]) : this.prisma.communityAnnouncement.findMany({
        where: {
          countryId: node.countryId,
          AND: [
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
            {
              // An announcement covers the queried node when its own node
              // contains it: COUNTRY covers everything in the country,
              // AREA requires the same adminAreaId, LOCALITY is exact.
              OR: [
                { level: 'COUNTRY' as const },
                ...(node.adminAreaId
                  ? [{ level: 'ADMIN_AREA' as const, adminAreaId: node.adminAreaId }]
                  : []),
                ...(node.localityId
                  ? [{ level: 'LOCALITY' as const, localityId: node.localityId }]
                  : []),
              ],
            },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          commission: {
            select: {
              commissionRef: true, isCaretaker: true,
              user: { select: { handle: true, profile: { select: { displayName: true } } } },
            },
          },
        },
      }),
    ]);
    return {
      commissions: commissions.map((c) => ({
        id: c.id, level: c.level, termStartAt: c.termStartAt, termEndsAt: c.termEndsAt,
        isCaretaker: c.isCaretaker,
        // Derived live from the commission row — the badge stands or falls
        // with the appointment; it is never a stored grant.
        badge: c.isCaretaker ? 'CARETAKER' : 'ELECTED',
        commissionRef: c.commissionRef, certificationRef: c.certificationRef,
        holder: c.user,
      })),
      elections: elections.map((e) => ({
        ...this.publicElection(e),
        candidacies: e.candidacies.map((c) => ({
          handle: c.user.handle,
          displayName: c.user.profile?.displayName ?? null,
          statement: c.statement,
        })),
      })),
      results: results.map((e) => {
        const tally = e.tallySnapshot as TallySnapshot | null;
        return {
          ...this.publicElection(e),
          winners: e.commissions.map((c) => ({
            userId: c.user.id, handle: c.user.handle,
            displayName: c.user.profile?.displayName ?? null,
            commissionRef: c.commissionRef,
          })),
          recall: e.kind === 'RECALL' && e.recallPetition
            ? {
                petitionRef: e.recallPetition.petitionRef,
                sheriffHandle: e.recallPetition.commission?.user.handle ?? null,
                commissionRef: e.recallPetition.commission?.commissionRef ?? null,
                reason: e.recallPetition.reason,
                choices: tally?.counts ?? null,
              }
            : null,
        };
      }),
      petitions: petitions.map((p) => ({
        id: p.id, petitionRef: p.petitionRef, level: p.level,
        status: p.status, reason: p.reason, threshold: p.threshold,
        signatureCount: p._count.signatures,
        closesAt: p.closesAt, qualifiedAt: p.qualifiedAt,
        commission: p.commission, election: p.election,
      })),
      announcements: announcements.map((a) => ({
        id: a.id, body: a.body, createdAt: a.createdAt, expiresAt: a.expiresAt,
        level: a.level, issuedBy: 'community_sheriff' as const,
        sheriff: {
          handle: a.commission.user.handle,
          displayName: a.commission.user.profile?.displayName ?? null,
          commissionRef: a.commission.commissionRef,
          caretaker: a.commission.isCaretaker,
        },
      })),
    };
  }

  // ---------------------------------------------------- participation

  /** Self-nomination during NOMINATIONS — candidacy is ACCEPTED by default. */
  async nominate(userId: string, electionId: string, statement?: string) {
    const election = await this.mustElection(electionId);
    if (election.kind === 'RECALL') {
      throw new BadRequestException('A recall election has no candidacies');
    }
    if (election.status !== 'NOMINATIONS') {
      throw new ConflictException('Nominations are not open for this election');
    }
    await this.assertCandidateEligible(userId, election);
    const existing = await this.prisma.electionCandidacy.findUnique({
      where: { electionId_userId: { electionId, userId } },
    });
    if (existing && existing.status !== 'WITHDRAWN') {
      throw new ConflictException('You are already a candidate in this election');
    }
    const candidacy = existing
      ? await this.prisma.electionCandidacy.update({
          where: { id: existing.id },
          data: { status: 'ACCEPTED', statement: statement ?? existing.statement },
        })
      : await this.prisma.electionCandidacy.create({
          data: { electionId, userId, statement, status: 'ACCEPTED' },
        });
    await this.audit(userId, 'governance.candidacy_accepted', electionId, { candidacyId: candidacy.id });
    return { candidacy };
  }

  async withdraw(userId: string, electionId: string) {
    const candidacy = await this.prisma.electionCandidacy.findUnique({
      where: { electionId_userId: { electionId, userId } },
    });
    if (!candidacy || candidacy.status === 'WITHDRAWN') {
      throw new NotFoundException('No active candidacy to withdraw');
    }
    const election = await this.mustElection(electionId);
    if (!['NOMINATIONS', 'VOTING'].includes(election.status)) {
      throw new ConflictException('Candidacy can no longer be withdrawn');
    }
    await this.prisma.electionCandidacy.update({
      where: { id: candidacy.id }, data: { status: 'WITHDRAWN' },
    });
    await this.audit(userId, 'governance.candidacy_withdrawn', electionId, { candidacyId: candidacy.id });
    return { withdrawn: true };
  }

  /**
   * Secure ballot — participation (WHO) and ballot (WHAT) are written in
   * one transaction but to separate tables; the ballot row has no voter
   * column. The participation unique index is the one-person-one-ballot
   * invariant (P2002 → 409 under concurrent attempts).
   *
   * The returned `receipt` is a one-time bearer code shown ONCE — only its
   * SHA-256 lands on the ballot row, so the voter can later verify
   * inclusion via `verifyReceipt` without any identity link.
   */
  async vote(
    userId: string, electionId: string,
    input: { candidacyId?: string; recallChoice?: 'RECALL' | 'RETAIN' },
  ) {
    const election = await this.mustElection(electionId);
    if (election.status !== 'VOTING') {
      throw new ConflictException('Voting is not open for this election');
    }
    // Explicit window check — a stale VOTING status must never admit a ballot.
    const now = Date.now();
    if (now < election.votingOpenAt.getTime() || now >= election.votingCloseAt.getTime()) {
      throw new ConflictException('Outside the voting window');
    }
    const isRecall = election.kind === 'RECALL';
    let candidacy: { id: string; userId: string } | null = null;
    if (isRecall) {
      // A recall ballot is a choice, never a candidacy.
      if (!input.recallChoice || input.candidacyId) {
        throw new BadRequestException('A recall ballot carries a recall choice, not a candidacy');
      }
    } else {
      if (!input.candidacyId || input.recallChoice) {
        throw new BadRequestException('This election requires a candidacy selection');
      }
      // Candidate impersonation: the selection must be an ACCEPTED candidacy
      // of THIS election — a foreign or fabricated id never lands.
      candidacy = await this.prisma.electionCandidacy.findFirst({
        where: { id: input.candidacyId, electionId, status: 'ACCEPTED' },
        select: { id: true, userId: true },
      });
      if (!candidacy) throw new BadRequestException('Not an accepted candidacy in this election');
    }
    await this.assertVoterEligible(userId, election);

    // Recusal — published rules:
    //  · the administering electoral admin (createdById) does not vote;
    //  · a candidate does not vote for themself — either is liftable only by
    //    explicit election policy.
    const vRules = (election.voterRules ?? {}) as EligibilityRules;
    const cRules = (election.candidateRules ?? {}) as EligibilityRules;
    if (election.createdById === userId && !vRules.allowCreatorVote) {
      throw new ForbiddenException('The administrator of this election is recused from voting');
    }
    if (!isRecall && candidacy!.userId === userId && !cRules.allowSelfVote) {
      throw new ForbiddenException('Candidates may not vote for themselves in this election');
    }

    const ballot = {
      electionId,
      candidacyId: candidacy?.id ?? null,
      recallChoice: isRecall ? input.recallChoice! : null,
    };
    const receipt = randomBytes(24).toString('base64url');
    const receiptHash = createHash('sha256').update(receipt).digest('hex');
    try {
      await this.prisma.$transaction(async (tx) => {
        // Participation first — the unique index rejects a duplicate before
        // any anonymous ballot is written, so a failed vote leaves nothing.
        await tx.electionParticipation.create({ data: { electionId, voterId: userId } });
        await tx.electionBallot.create({ data: { ...ballot, receiptHash } });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const target = (e.meta?.target as string[] | undefined) ?? [];
        if (target.some((t) => t.includes('voter') || t.includes('election_id'))) {
          throw new ConflictException('Ballot already cast in this election');
        }
        // receipt_hash collision — cryptographically negligible; regenerate once.
        return this.retryReceipt(userId, electionId, ballot);
      }
      throw e;
    }
    // Secret-ballot audit — participation is logged, never the choice.
    await this.audit(userId, 'governance.ballot_cast', electionId, {});
    return { cast: true, receipt };
  }

  /** Second attempt on a (negligible) receipt-hash collision. */
  private async retryReceipt(
    userId: string, electionId: string,
    ballot: { candidacyId: string | null; recallChoice: 'RECALL' | 'RETAIN' | null },
  ) {
    const receipt = randomBytes(24).toString('base64url');
    const receiptHash = createHash('sha256').update(receipt).digest('hex');
    await this.prisma.electionBallot.create({ data: { electionId, ...ballot, receiptHash } });
    await this.audit(userId, 'governance.ballot_cast', electionId, {});
    return { cast: true, receipt };
  }

  /**
   * Receipt verification — the holder of a one-time receipt code confirms
   * their ballot is in the tally set. The code is never stored; only its
   * SHA-256 is on the ballot row. The endpoint is public: possession of the
   * code IS the credential, and a guessed code is computationally infeasible.
   */
  async verifyReceipt(electionId: string, code: string) {
    const receiptHash = createHash('sha256').update(code).digest('hex');
    const ballot = await this.prisma.electionBallot.findUnique({
      where: { receiptHash },
      select: { electionId: true, createdAt: true },
    });
    if (!ballot || ballot.electionId !== electionId) {
      throw new NotFoundException('No ballot matches that receipt');
    }
    // Inclusion proof only — the choice is deliberately withheld. A receipt
    // that revealed the ballot's content would let a voter PROVE their vote
    // to a third party: coercion and vote-selling both collapse if no
    // evidence of the chosen candidacy/choice can be produced.
    return { counted: true, castAt: ballot.createdAt };
  }

  /**
   * Eligible voters may challenge a tally on the published grounds —
   * the election moves to CHALLENGED and certification stays paused
   * until an electoral admin decides it.
   */
  async challenge(
    userId: string, electionId: string,
    input: { body: string; kind: ChallengeKind; evidence?: string },
  ) {
    const election = await this.mustElection(electionId);
    if (election.status !== 'TALLYING') {
      throw new ConflictException('Challenges are only open during tallying');
    }
    if (election.challengesCloseAt && election.challengesCloseAt <= new Date()) {
      throw new ConflictException('The challenge window for this election has closed');
    }
    const voted = await this.prisma.electionParticipation.findFirst({
      where: { electionId, voterId: userId }, select: { id: true },
    });
    if (!voted) throw new ForbiddenException('Only voters in this election may challenge its result');
    const open = await this.prisma.electionChallenge.findFirst({
      where: { electionId, status: 'OPEN' }, select: { id: true },
    });
    if (open) throw new ConflictException('An open challenge already exists for this election');
    const challenge = await this.prisma.$transaction(async (tx) => {
      const c = await tx.electionChallenge.create({
        data: {
          electionId, challengerId: userId,
          body: input.body, kind: input.kind, evidence: input.evidence ?? null,
        },
      });
      await tx.communityElection.update({
        where: { id: electionId }, data: { status: 'CHALLENGED' },
      });
      return c;
    });
    await this.audit(userId, 'governance.challenge_filed', electionId, {
      challengeId: challenge.id, kind: input.kind,
    });
    await this.notifyElectoralAdmins(
      election.id, 'Election challenged',
      `A challenge was filed against an election in ${await this.nodeLabel(election)}. Certification is paused.`,
      `gov:challenge:${challenge.id}`,
    );
    return { challenge };
  }

  // -------------------------------------------------------- admin ops

  async schedule(actor: ElectoralActor, input: ScheduleInput) {
    this.requirePerm(actor, 'election.create');
    const adminId = actor.id;
    const node = await this.validateNode(input);
    // Pilot boundary — while a pilot country list is configured, elections
    // may only be scheduled inside it.
    await this.gate.assertPilotCountry(node.countryId);
    this.validateWindows(input);
    this.validateConfig(input);
    // One office, one live election — a concurrent non-terminal election
    // on the same node is a conflicting design and refused.
    const conflict = await this.prisma.communityElection.findFirst({
      where: {
        ...node,
        status: { in: ['SCHEDULED', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CHALLENGED'] },
      },
      select: { id: true, status: true },
    });
    if (conflict) {
      throw new ConflictException(`A ${conflict.status.toLowerCase()} election already covers this office and jurisdiction`);
    }
    const election = await this.prisma.communityElection.create({
      data: {
        ...node,
        seats: Math.max(1, input.seats ?? 1),
        nominationsOpenAt: input.nominationsOpenAt,
        nominationsCloseAt: input.nominationsCloseAt,
        votingOpenAt: input.votingOpenAt,
        votingCloseAt: input.votingCloseAt,
        name: input.name ?? null,
        description: input.description ?? null,
        votingMethod: input.votingMethod ?? 'PLURALITY',
        minParticipation: input.minParticipation ?? 0,
        tieBreak: input.tieBreak ?? 'EARLIEST_CANDIDACY',
        termDays: input.termDays ?? null,
        challengeWindowHours: input.challengeWindowHours ?? 48,
        challengesCloseAt: this.challengeDeadline(input),
        voterRules: input.voterRules ? (input.voterRules as Prisma.InputJsonValue) : Prisma.JsonNull,
        candidateRules: input.candidateRules ? (input.candidateRules as Prisma.InputJsonValue) : Prisma.JsonNull,
        createdById: adminId,
      },
    });
    // Mandatory caretaker follow-up: an election scheduled on a caretaker's
    // node is recorded as its succession plan.
    await this.prisma.sheriffCommission.updateMany({
      where: {
        isCaretaker: true, status: 'ACTIVE', followUpElectionId: null,
        level: node.level, countryId: node.countryId,
        adminAreaId: node.adminAreaId, localityId: node.localityId,
      },
      data: { followUpElectionId: election.id },
    });
    await this.audit(adminId, 'governance.election_scheduled', election.id, {
      level: election.level, seats: election.seats,
      votingMethod: election.votingMethod, minParticipation: election.minParticipation,
    });
    return { election: this.publicElection(election), published: false };
  }

  /**
   * Draft → published — the public announcement. The sweep only advances
   * published elections, so publication is the point of no quiet return:
   * from here every material change goes through amend() with audit+notice.
   */
  async publish(actor: ElectoralActor, electionId: string) {
    this.requirePerm(actor, 'election.create');
    const election = await this.mustElection(electionId);
    if (election.status !== 'SCHEDULED') {
      throw new ConflictException('Only a scheduled draft can be published');
    }
    if (election.publishedAt) throw new ConflictException('Election is already published');
    const updated = await this.prisma.communityElection.update({
      where: { id: electionId },
      data: { publishedAt: new Date(), publishedById: actor.id },
    });
    await this.audit(actor.id, 'governance.election_published', electionId, {});
    await this.notifyFollowers('governance.election_published', election, 'Sheriff election announced',
      `A sheriff election was announced for ${await this.nodeLabel(election)} — nominations open ${election.nominationsOpenAt.toDateString()}.`,
      `gov:published:${electionId}`);
    return { election: this.publicElection(updated), published: true };
  }

  /**
   * Material amendment — permitted while SCHEDULED only. Every change is
   * audited and, once published, communicated to followers: the charter
   * forbids silent rule changes.
   */
  async amend(actor: ElectoralActor, electionId: string, patch: Partial<ScheduleInput>) {
    this.requirePerm(actor, 'election.create');
    const election = await this.mustElection(electionId);
    if (election.status !== 'SCHEDULED') {
      throw new ConflictException('Election rules are frozen once nominations open');
    }
    const data: Prisma.CommunityElectionUpdateInput = {};
    const changed: string[] = [];
    for (const key of AMENDABLE_KEYS) {
      if (patch[key] === undefined) continue;
      changed.push(key);
    }
    if (!changed.length) throw new BadRequestException('Nothing to amend');
    const merged: Record<string, unknown> = { ...election };
    for (const key of AMENDABLE_KEYS) {
      if (patch[key] !== undefined) merged[key] = patch[key];
    }
    const mergedInput = merged as unknown as ScheduleInput;
    if (changed.some((k) => k.endsWith('At'))) this.validateWindows(mergedInput);
    this.validateConfig(mergedInput);

    if (patch.name !== undefined) data.name = patch.name ?? null;
    if (patch.description !== undefined) data.description = patch.description ?? null;
    if (patch.seats !== undefined) data.seats = Math.max(1, patch.seats ?? 1);
    if (patch.votingMethod !== undefined) data.votingMethod = patch.votingMethod;
    if (patch.minParticipation !== undefined) data.minParticipation = patch.minParticipation;
    if (patch.tieBreak !== undefined) data.tieBreak = patch.tieBreak;
    if (patch.termDays !== undefined) data.termDays = patch.termDays ?? null;
    if (patch.challengeWindowHours !== undefined) data.challengeWindowHours = patch.challengeWindowHours;
    if (patch.voterRules !== undefined) data.voterRules = patch.voterRules ? (patch.voterRules as Prisma.InputJsonValue) : Prisma.JsonNull;
    if (patch.candidateRules !== undefined) data.candidateRules = patch.candidateRules ? (patch.candidateRules as Prisma.InputJsonValue) : Prisma.JsonNull;
    if (patch.nominationsOpenAt !== undefined) data.nominationsOpenAt = patch.nominationsOpenAt;
    if (patch.nominationsCloseAt !== undefined) data.nominationsCloseAt = patch.nominationsCloseAt;
    if (patch.votingOpenAt !== undefined) data.votingOpenAt = patch.votingOpenAt;
    if (patch.votingCloseAt !== undefined) data.votingCloseAt = patch.votingCloseAt;
    if (patch.challengeWindowHours !== undefined || patch.votingCloseAt !== undefined) {
      data.challengesCloseAt = this.challengeDeadline(mergedInput);
    }

    const updated = await this.prisma.communityElection.update({ where: { id: electionId }, data });
    await this.audit(actor.id, 'governance.election_amended', electionId, { changed });
    if (election.publishedAt) {
      await this.notifyFollowers('governance.election_amended', election, 'Election rules amended',
        `The announced sheriff election for ${await this.nodeLabel(election)} was amended (${changed.join(', ')}).`,
        `gov:amended:${electionId}:${updated.publishedAt?.getTime() ?? ''}:${changed.join(',')}`);
    }
    return { election: this.publicElection(updated), changed };
  }

  async cancel(actor: ElectoralActor, electionId: string, reason: string, reviewerId?: string) {
    const election = await this.mustElection(electionId);
    if (['CERTIFIED', 'CANCELLED', 'OVERRIDDEN'].includes(election.status)) {
      throw new ConflictException(`Election is already ${election.status.toLowerCase()}`);
    }
    const adminId = actor.id;
    // Open-phase cancellation is electoral work; cancelling a frozen tally
    // or a challenged election is an exceptional (global-tier) intervention
    // that also needs a countersignature when second-review is on.
    if (['TALLYING', 'CHALLENGED'].includes(election.status)) {
      this.requirePerm(actor, 'election.force_cancel');
      await this.assertSecondReviewer(actor, reviewerId, [election.createdById]);
    } else {
      this.requirePerm(actor, 'election.cancel');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.communityElection.update({
        where: { id: electionId },
        data: { status: 'CANCELLED', cancelledReason: reason },
      });
      await tx.electionChallenge.updateMany({
        where: { electionId, status: 'OPEN' },
        data: { status: 'REJECTED', decisionById: adminId, decisionNote: 'Election cancelled', decidedAt: new Date() },
      });
    });
    await this.audit(adminId, 'governance.election_cancelled', electionId, {
      reason, reviewerId: reviewerId ?? null, phase: election.status,
    });
    await this.notifyFollowers('governance.election_cancelled', election, 'Election cancelled',
      `The ${await this.nodeLabel(election)} sheriff election was cancelled.`, `gov:cancel:${electionId}`);
    return { cancelled: true };
  }

  /**
   * Exceptional override — GLOBAL ADMIN only (`election.override` is never
   * in the ELECTORAL catalog). Voids an election at any non-final phase,
   * including CERTIFIED: minted commissions are revoked through the normal
   * end-of-commission machinery (handback + succession alarm).
   *
   * The historical record is never rewritten — status, certifiedAt,
   * resultRef, tally snapshot and every ballot stay intact. The
   * ElectionOverride row is the complete intervention record: initiating
   * administrator, reason, charter policy reference, previous and new
   * state snapshots, timestamp — plus the `governance.election_overridden`
   * audit entry.
   */
  async override(actor: ElectoralActor, electionId: string, input: { reason: string; policyRef: string }) {
    this.requirePerm(actor, 'election.override');
    const adminId = actor.id;
    const election = await this.prisma.communityElection.findUnique({
      where: { id: electionId },
      include: {
        commissions: { select: { id: true, status: true, userId: true, level: true, countryId: true, adminAreaId: true, localityId: true, termEndsAt: true } },
      },
    });
    if (!election) throw new NotFoundException('Election not found');
    if (['CANCELLED', 'OVERRIDDEN'].includes(election.status)) {
      throw new ConflictException(`Election is already ${election.status.toLowerCase()}`);
    }

    const affected = election.commissions.filter((c) => ['ACTIVE', 'SUSPENDED'].includes(c.status));
    const previousState = {
      status: election.status,
      certifiedAt: election.certifiedAt, resultRef: election.resultRef,
      commissions: election.commissions.map((c) => ({ id: c.id, status: c.status })),
    };
    const overrideRef = `OI-V-${randomBytes(4).toString('hex').toUpperCase()}`;
    const newState = {
      status: 'OVERRIDDEN',
      revokedCommissionIds: affected.map((c) => c.id),
    };

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.communityElection.update({
        where: { id: electionId },
        data: { status: 'OVERRIDDEN' },
      });
      await tx.electionChallenge.updateMany({
        where: { electionId, status: 'OPEN' },
        data: { status: 'REJECTED', decisionById: adminId, decisionNote: 'Election voided by override', decidedAt: new Date() },
      });
      return tx.electionOverride.create({
        data: {
          overrideRef, electionId, adminId, action: 'VOID',
          reason: input.reason, policyRef: input.policyRef,
          previousState, newState,
        },
      });
    });

    // Commissions minted by this election end through the standard
    // machinery — same handback, holder notice and succession alarm as a
    // revocation, never a silent delete.
    for (const c of affected) {
      await this.prisma.sheriffCommission.update({
        where: { id: c.id },
        data: { status: 'REVOKED', revokedAt: new Date(), revokedById: adminId, revokeReason: `Election voided by override ${overrideRef}` },
      });
      await this.finishCommissionEnd(adminId, c as SheriffCommission, 'REVOKED', {
        reason: `Election voided by override ${overrideRef}: ${input.reason}`,
      });
    }

    await this.audit(adminId, 'governance.election_overridden', electionId, {
      overrideRef, action: 'VOID', reason: input.reason, policyRef: input.policyRef,
      previousStatus: election.status, revokedCommissionIds: newState.revokedCommissionIds,
    });
    await this.notifyFollowers('governance.election_overridden', election, 'Election voided',
      `The ${await this.nodeLabel(election)} election (${overrideRef}) was voided by an exceptional administrative intervention under charter provision ${input.policyRef}.`,
      `gov:override:${electionId}`);
    await this.notifyElectoralAdmins(
      row.id, 'Election override — exceptional intervention',
      `${overrideRef}: an election was voided by global administration (${input.policyRef}). Review the override record.`,
      `gov:override-alarm:${row.id}`);
    return { overridden: true, overrideRef, previousStatus: election.status, revokedCommissionIds: newState.revokedCommissionIds };
  }

  /** Override register — the public intervention ledger (electoral-readable). */
  async listOverrides(electionId?: string) {
    const items = await this.prisma.electionOverride.findMany({
      where: electionId ? { electionId } : {},
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        admin: { select: { handle: true } },
        election: { select: { id: true, name: true, level: true, status: true, kind: true, resultRef: true } },
      },
    });
    return items.map((o) => ({
      id: o.id, overrideRef: o.overrideRef, action: o.action,
      reason: o.reason, policyRef: o.policyRef,
      previousState: o.previousState, newState: o.newState, createdAt: o.createdAt,
      admin: { handle: o.admin.handle },
      election: o.election,
    }));
  }

  /**
   * Electoral audit history — the governance.* slice of the platform audit
   * log. ELECTORAL-tier readable: admins see the trail of their own
   * mandate without needing the platform-wide audit surface.
   */
  async governanceAudit(query: { action?: string; take?: number; cursor?: string }) {
    const take = Math.min(query.take ?? 50, 100);
    const items = await this.prisma.auditLog.findMany({
      where: {
        action: query.action
          ? { startsWith: query.action }
          : { startsWith: 'governance.' },
      },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: { actor: { select: { handle: true } } },
    });
    return {
      items: items.slice(0, take).map((a) => ({
        id: a.id, action: a.action, targetType: a.targetType, targetId: a.targetId,
        metadata: a.metadata, createdAt: a.createdAt,
        actor: a.actor ? { handle: a.actor.handle } : null,
      })),
      nextCursor: items.length > take ? items[take - 1].id : null,
    };
  }

  async disqualify(actor: ElectoralActor, candidacyId: string, reason: string) {
    this.requirePerm(actor, 'election.candidate');
    const adminId = actor.id;
    const candidacy = await this.prisma.electionCandidacy.findUnique({
      where: { id: candidacyId },
      include: { election: { select: { id: true, status: true, level: true, countryId: true, adminAreaId: true, localityId: true } } },
    });
    if (!candidacy) throw new NotFoundException('Candidacy not found');
    if (!['NOMINATED', 'ACCEPTED'].includes(candidacy.status)) {
      throw new ConflictException(`Candidacy is already ${candidacy.status.toLowerCase()}`);
    }
    await this.prisma.electionCandidacy.update({
      where: { id: candidacyId },
      data: { status: 'DISQUALIFIED', decidedById: adminId },
    });
    await this.audit(adminId, 'governance.candidacy_disqualified', candidacy.election.id, {
      candidacyId, userId: candidacy.userId, reason,
    });
    await this.emit('governance.candidacy_disqualified', candidacy.election.id, {
      audience: 'users', userIds: [candidacy.userId],
      title: 'Candidacy disqualified',
      body: 'Your sheriff candidacy was disqualified by the electoral administration.',
      targetType: 'ELECTION', targetId: candidacy.election.id,
      key: `gov:dq:${candidacyId}`,
    });
    return { disqualified: true };
  }

  /**
   * TALLYING → CERTIFIED + commission mint — the only election path to
   * a commission. Atomic: every gate is verified, then the certification
   * record (certifier, reviewer, timestamp, official resultRef) and the
   * commission mint commit in ONE transaction — a partial certification
   * can never exist.
   */
  async certify(actor: ElectoralActor, electionId: string, reviewerId?: string) {
    this.requirePerm(actor, 'election.certify');
    const adminId = actor.id;
    const election = await this.mustElection(electionId);
    if (election.status !== 'TALLYING') {
      throw new ConflictException('Only a tallied election can be certified');
    }
    if (election.kind === 'RECALL') {
      return this.certifyRecall(actor, election, reviewerId);
    }

    // The full pre-certification checklist — any failed gate refuses the
    // certification and the complete report lands in the audit trail.
    const verification = await this.verificationReport(election);
    if (!verification.ok) {
      await this.audit(adminId, 'governance.certify_blocked', electionId, {
        failed: verification.checks.filter((c) => !c.ok).map((c) => c.key),
        report: verification,
      });
      const reasons = verification.checks.filter((c) => !c.ok).map((c) => c.detail).join('; ');
      throw new ConflictException(`Certification refused — ${reasons}`);
    }
    const snapshot = (election.tallySnapshot ?? {}) as unknown as TallySnapshot;
    const counts = snapshot.counts ?? {};

    // Winners: top `seats` ACCEPTED candidacies — votes desc, then the
    // election's configured deterministic tie-break.
    const candidacies = await this.prisma.electionCandidacy.findMany({
      where: { electionId, status: 'ACCEPTED' },
      orderBy: { createdAt: 'asc' },
      select: { id: true, userId: true, createdAt: true },
    });
    const accountAge = new Map<string, number>();
    if (election.tieBreak === 'OLDEST_ACCOUNT') {
      const users = await this.prisma.user.findMany({
        where: { id: { in: candidacies.map((c) => c.userId) } },
        select: { id: true, createdAt: true },
      });
      users.forEach((u) => accountAge.set(u.id, u.createdAt.getTime()));
    }
    const winners = candidacies
      .map((c) => ({ ...c, votes: counts[c.id] ?? 0 }))
      .sort((a, b) => b.votes - a.votes ||
        (election.tieBreak === 'OLDEST_ACCOUNT'
          ? (accountAge.get(a.userId) ?? Infinity) - (accountAge.get(b.userId) ?? Infinity)
          : a.createdAt.getTime() - b.createdAt.getTime()))
      .slice(0, election.seats);
    if (!winners.length) throw new ConflictException('No eligible candidacies to certify');

    // Separation of duties — the election's own manager never counts as
    // its reviewer when second-review is configured.
    await this.assertSecondReviewer(actor, reviewerId, [election.createdById]);

    const termDays = election.termDays
      ?? await this.configInt('governance.sheriffTermDays', DEFAULT_SHERIFF_TERM_DAYS);
    const now = new Date();
    const termEnds = new Date(now.getTime() + termDays * DAY_MS);
    // Official result reference — deterministic from the verified tally,
    // so the reference itself is evidence the certified result is the
    // frozen one (a rewritten tally would yield a different ref).
    const resultRef = `OI-${electionId.slice(0, 8)}-${(snapshot.digest ?? '').slice(0, 8)}`.toUpperCase();

    const commissions = await this.prisma.$transaction(async (tx) => {
      // Succession: an elected sheriff replaces any caretaker on this node —
      // caretaker appointments never quietly persist past their successor.
      await tx.sheriffCommission.updateMany({
        where: {
          isCaretaker: true, status: 'ACTIVE',
          level: election.level, countryId: election.countryId,
          adminAreaId: election.adminAreaId, localityId: election.localityId,
        },
        data: { status: 'EXPIRED', followUpElectionId: electionId },
      });
      const rows = await this.issueFromElection(tx, election, winners, adminId, resultRef, now, termEnds);
      await tx.communityElection.update({
        where: { id: electionId },
        data: {
          status: 'CERTIFIED', certifiedById: adminId, certifiedAt: now,
          certifiedReviewerId: reviewerId ?? null, resultRef,
        },
      });
      return rows;
    });

    await this.audit(adminId, 'governance.election_certified', electionId, {
      seats: election.seats, winners: winners.map((w) => ({ candidacyId: w.id, userId: w.userId, votes: w.votes })),
      reviewerId: reviewerId ?? null, resultRef, tallyDigest: snapshot.digest ?? null,
      skipped: commissions.skipped, superseded: commissions.superseded,
    });
    // A skipped winner leaves the seat vacant — succession is required.
    if (commissions.skipped.length) {
      await this.audit(adminId, 'governance.succession_required', electionId, {
        reason: 'winner_ineligible_at_commissioning', skipped: commissions.skipped,
      });
      await this.notifyElectoralAdmins(
        electionId, 'Certified seat left vacant',
        `A certified election could not commission ${commissions.skipped.length} winner(s) — a succession path (re-run or appointment) is needed.`,
        `gov:vacant-seat:${electionId}`,
      );
    }
    const label = await this.nodeLabel(election);
    for (const c of commissions.rows) {
      await this.emit('governance.commission_issued', c.id, {
        audience: 'users', userIds: [c.userId],
        title: 'You have been commissioned as Sheriff',
        body: `The ${label} election is certified — commission ${c.commissionRef} runs until ${termEnds.toDateString()}.`,
        targetType: 'ELECTION', targetId: electionId,
        key: `gov:commissioned:${electionId}`,
      });
    }
    await this.notifyFollowers('governance.results_certified', election, 'Sheriff commissioned',
      `The ${label} election is certified and sheriff commission${commissions.rows.length > 1 ? 's are' : ' is'} active.`,
      `gov:certified:${electionId}`);
    return { certified: true, resultRef, commissions: commissions.rows, skipped: commissions.skipped };
  }

  /**
   * Recall certification (PROMPT 16) — a RECALL election terminates the
   * commission it was called against when RECALL ballots clear the
   * charter-configured approval share (default simple majority of votes
   * cast). No commissions are minted; a retained sheriff serves on.
   * "Not arbitrary removal": the margin comes from election policy
   * (`governance.recallApprovalPct`), and the same integrity checklist,
   * challenge window and countersignature rules apply as any election.
   */
  private async certifyRecall(
    actor: ElectoralActor, election: CommunityElection, reviewerId?: string,
  ) {
    const adminId = actor.id;
    const verification = await this.verificationReport(election);
    if (!verification.ok) {
      await this.audit(adminId, 'governance.certify_blocked', election.id, {
        failed: verification.checks.filter((c) => !c.ok).map((c) => c.key),
        report: verification, kind: 'RECALL',
      });
      const reasons = verification.checks.filter((c) => !c.ok).map((c) => c.detail).join('; ');
      throw new ConflictException(`Certification refused — ${reasons}`);
    }
    await this.assertSecondReviewer(actor, reviewerId, [election.createdById]);

    const snapshot = (election.tallySnapshot ?? {}) as unknown as TallySnapshot;
    const counts = snapshot.counts ?? {};
    const recall = counts['RECALL'] ?? 0;
    const retain = counts['RETAIN'] ?? 0;
    const turnout = recall + retain;
    const approvalPct = await this.configInt('governance.recallApprovalPct', 50);
    // The recall bar: approvalPct% of ballots cast must say RECALL.
    // Strict comparison — at exactly 50% the incumbent is retained.
    const recalled = turnout > 0 && recall * 100 > approvalPct * turnout;
    const now = new Date();
    const resultRef = `OI-R-${election.id.slice(0, 8)}-${(snapshot.digest ?? '').slice(0, 8)}`.toUpperCase();

    const petition = election.recallPetitionId
      ? await this.prisma.recallPetition.findUnique({ where: { id: election.recallPetitionId } })
      : null;
    const commission = petition
      ? await this.prisma.sheriffCommission.findUnique({ where: { id: petition.commissionId } })
      : null;

    await this.prisma.$transaction(async (tx) => {
      if (recalled && commission && ['ACTIVE', 'SUSPENDED'].includes(commission.status)) {
        await tx.sheriffCommission.update({
          where: { id: commission.id },
          data: {
            status: 'REVOKED', revokedById: adminId, revokedAt: now,
            revokeReason: `Community recall — certified ${resultRef}`,
          },
        });
      }
      if (petition) {
        await tx.recallPetition.update({
          where: { id: petition.id }, data: { status: 'COMPLETED' },
        });
      }
      await tx.communityElection.update({
        where: { id: election.id },
        data: {
          status: 'CERTIFIED', certifiedById: adminId, certifiedAt: now,
          certifiedReviewerId: reviewerId ?? null, resultRef,
        },
      });
    });

    await this.audit(adminId, 'governance.recall_certified', election.id, {
      petitionRef: petition?.petitionRef ?? null, commissionId: commission?.id ?? null,
      recall, retain, turnout, approvalPct, recalled, resultRef,
      reviewerId: reviewerId ?? null, tallyDigest: snapshot.digest ?? null,
    });
    if (recalled && commission) {
      await this.finishCommissionEnd(adminId, commission, 'REVOKED', {
        reason: `Community recall — certified ${resultRef}`, reviewerId,
      });
    }
    const label = await this.nodeLabel(election);
    if (commission) {
      await this.emit('governance.recall_certified', election.id, {
        audience: 'users', userIds: [commission.userId],
        title: recalled ? 'Recalled by your community' : 'Recall vote did not pass',
        body: recalled
          ? `The ${label} recall vote is certified — your commission is revoked (${resultRef}).`
          : `The ${label} recall vote is certified — ${recall} recall / ${retain} retain. Your commission stands.`,
        targetType: 'ELECTION', targetId: election.id,
        key: `gov:recall-outcome:${election.id}`,
      });
    }
    await this.notifyFollowers('governance.recall_certified', election, recalled ? 'Sheriff recalled' : 'Recall vote concluded',
      `The ${label} recall vote is certified: ${recall} recall / ${retain} retain — the sheriff ${recalled ? 'is removed' : 'is retained'}.`,
      `gov:recall-certified:${election.id}`);
    return { certified: true, resultRef, recalled, recall, retain };
  }

  /**
   * Formal commissioning (PROMPT 11) — issues commissions to certified
   * winners inside the certification transaction. Every gate re-verifies:
   *   · candidacy is an ACCEPTED winner of THIS election (caller's query)
   *   · jurisdiction = the election's validated node (never client input)
   *   · seats: winners.length ≤ election.seats (caller's slice)
   *   · candidate still eligible (ACTIVE account, USER role, no ALL_WRITE)
   *   · no conflicting active appointment — a same-node ACTIVE commission
   *     is SUPERSEDED (renewal); a cross-node one skips the winner
   *   · term bounds were resolved by the caller (7–730d or default)
   * Skips are audited — a winner who can't serve leaves a vacant seat,
   * which certify then flags for succession.
   */
  async issueFromElection(
    tx: Prisma.TransactionClient,
    election: CommunityElection,
    winners: { id: string; userId: string; createdAt: Date; votes: number }[],
    adminId: string, resultRef: string, termStart: Date, termEnds: Date,
  ) {
    const rows: SheriffCommission[] = [];
    const skipped: { userId: string; reason: string }[] = [];
    const superseded: string[] = [];
    for (const w of winners) {
      // Still-eligible gate — a winner suspended or sanctioned between the
      // ballot and certification cannot hold the office.
      const user = await tx.user.findUnique({
        where: { id: w.userId }, select: { status: true, role: true },
      });
      const restricted = await tx.userRestriction.findFirst({
        where: {
          userId: w.userId, kind: 'ALL_WRITE', liftedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: termStart } }],
        },
        select: { id: true },
      });
      if (!user || user.status !== 'ACTIVE' || user.role !== 'USER' || restricted) {
        skipped.push({ userId: w.userId, reason: 'no longer eligible' });
        continue;
      }
      // Conflicting active appointment — a sheriff holds exactly one office.
      const live = await tx.sheriffCommission.findMany({
        where: { userId: w.userId, status: 'ACTIVE', termEndsAt: { gt: termStart } },
      });
      const sameNode = live.find((c) =>
        c.level === election.level && c.countryId === election.countryId &&
        c.adminAreaId === election.adminAreaId && c.localityId === election.localityId);
      if (live.some((c) => c.id !== sameNode?.id)) {
        skipped.push({ userId: w.userId, reason: 'holds an active commission in another jurisdiction' });
        continue;
      }
      if (sameNode) {
        await tx.sheriffCommission.update({
          where: { id: sameNode.id }, data: { status: 'SUPERSEDED' },
        });
        superseded.push(sameNode.id);
      }
      rows.push(await tx.sheriffCommission.create({
        data: {
          userId: w.userId, electionId: election.id,
          level: election.level, countryId: election.countryId,
          adminAreaId: election.adminAreaId, localityId: election.localityId,
          status: 'ACTIVE', termStartAt: termStart, termEndsAt: termEnds,
          appointedById: adminId,
          commissionRef: `OI-C-${election.id.slice(0, 8)}-${w.userId.slice(0, 8)}`.toUpperCase(),
          certificationRef: resultRef,
        },
      }));
    }
    if (skipped.length || superseded.length) {
      await tx.auditLog.create({
        data: {
          actorId: adminId, action: 'governance.commission_issued',
          targetType: 'ELECTION', targetId: election.id,
          metadata: {
            issued: rows.map((c) => c.commissionRef),
            skipped, superseded,
          },
        },
      });
    }
    return { rows, skipped, superseded };
  }

  /**
   * The end-of-commission ritual (PROMPT 11) — run after any terminal
   * status write (REVOKE/RESIGN/EXPIRE/SUPERSEDE): collects the
   * commission's still-open cases (they stay in the jurisdiction queue —
   * the handback is structural), audits `commission_ended`, notifies the
   * holder, and fires the succession workflow when no live election or
   * other active commission covers the node. Records are never deleted.
   */
  async finishCommissionEnd(
    actorId: string | null,
    commission: SheriffCommission,
    to: 'REVOKED' | 'EXPIRED' | 'RESIGNED' | 'SUPERSEDED',
    opts: { reason?: string; reviewerId?: string } = {},
  ) {
    // Pending cases the ended commission touched — handed back to the
    // jurisdiction queue for the successor.
    const links = await this.prisma.sheriffAction.findMany({
      where: { commissionId: commission.id, reversedAt: null },
      select: { caseId: true },
    });
    const pendingCases = links.length
      ? await this.prisma.moderationCase.findMany({
          where: { id: { in: links.map((l) => l.caseId) }, status: { in: ['OPEN', 'TRIAGED'] } },
          select: { id: true },
        })
      : [];
    const pendingCaseIds = pendingCases.map((c) => c.id);

    await this.audit(actorId, 'governance.commission_ended', commission.id, {
      to, userId: commission.userId, reason: opts.reason ?? null,
      reviewerId: opts.reviewerId ?? null, pendingCaseIds,
    });
    await this.emit('governance.commission_ended', commission.id, {
      audience: 'users', userIds: [commission.userId],
      title: `Sheriff commission ${to.toLowerCase()}`,
      body: `Your sheriff commission is now ${to.toLowerCase()}${opts.reason ? `: ${opts.reason}` : ''}${pendingCaseIds.length ? ` — ${pendingCaseIds.length} open case(s) return to the jurisdiction queue.` : '.'}`,
      targetType: 'COMMISSION', targetId: commission.id,
      key: 'gov:commission-ended',
    });

    // Succession — if no live election and no other active commission
    // covers this node, the seat is vacant: electoral must schedule one.
    const now = new Date();
    const [cover, successor] = await Promise.all([
      this.prisma.sheriffCommission.findFirst({
        where: {
          level: commission.level, countryId: commission.countryId,
          adminAreaId: commission.adminAreaId, localityId: commission.localityId,
          status: 'ACTIVE', termEndsAt: { gt: now }, id: { not: commission.id },
        },
        select: { id: true },
      }),
      this.prisma.communityElection.findFirst({
        where: {
          level: commission.level, countryId: commission.countryId,
          adminAreaId: commission.adminAreaId, localityId: commission.localityId,
          status: { in: ['SCHEDULED', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CHALLENGED'] },
        },
        select: { id: true },
      }),
    ]);
    if (!cover && !successor) {
      await this.audit(actorId, 'governance.succession_required', commission.id, {
        node: {
          level: commission.level, countryId: commission.countryId,
          adminAreaId: commission.adminAreaId, localityId: commission.localityId,
        },
        reason: `commission_${to.toLowerCase()}`,
      });
      await this.notifyElectoralAdmins(
        commission.id, 'Sheriff seat vacant — successor election needed',
        `The ${commission.level.toLowerCase().replace('_', ' ')} seat is vacant (${to.toLowerCase()})${pendingCaseIds.length ? ` and ${pendingCaseIds.length} case(s) await a successor` : ''}. Schedule a replacement election.`,
        `gov:succession:${commission.id}`,
      );
    }
    return { pendingCaseIds };
  }

  /**
   * Direct appointment — the bootstrap path (electionId: null). Same
   * eligibility rules, same audit trail; used until the first elections
   * exist or to fill vacancies mid-term.
   */
  async appoint(actor: ElectoralActor, input: GeoNode & { userId: string; termDays?: number }) {
    this.requirePerm(actor, 'commission.issue');
    const adminId = actor.id;
    const node = await this.validateNode(input);
    const target = await this.prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, status: true, role: true },
    });
    if (!target || target.status !== 'ACTIVE') throw new NotFoundException('User not found or not active');
    if (target.role !== 'USER') {
      throw new BadRequestException('Commissions can only be granted to ordinary users — sheriffs keep USER role');
    }
    // One active commission per user — a sheriff serves a single
    // jurisdiction; the partial unique index is the DB-level guard.
    const overlap = await this.prisma.sheriffCommission.findFirst({
      where: { userId: input.userId, status: 'ACTIVE', termEndsAt: { gt: new Date() } },
      select: { id: true },
    });
    if (overlap) throw new ConflictException('User already holds an active commission');
    const termDays = input.termDays ?? await this.configInt('governance.sheriffTermDays', DEFAULT_SHERIFF_TERM_DAYS);
    const now = new Date();
    const commission = await this.prisma.sheriffCommission.create({
      data: {
        userId: input.userId, electionId: null,
        ...node,
        status: 'ACTIVE', termStartAt: now,
        termEndsAt: new Date(now.getTime() + termDays * DAY_MS),
        appointedById: adminId,
        commissionRef: `OI-C-${randomBytes(4).toString('hex').toUpperCase()}`,
      },
    });
    await this.audit(adminId, 'governance.commission_appointed', commission.id, {
      userId: input.userId, level: node.level, termDays,
    });
    await this.emit('governance.commission_issued', commission.id, {
      audience: 'users', userIds: [input.userId],
      title: 'You have been appointed Sheriff',
      body: `Your commission for ${await this.nodeLabel(node)} is now active.`,
      targetType: 'COMMISSION', targetId: commission.id,
      key: 'gov:appointed',
    });
    return { commission };
  }

  async setCommissionStatus(
    actor: ElectoralActor, commissionId: string,
    to: 'SUSPENDED' | 'REVOKED', reason: string, reviewerId?: string,
  ) {
    this.requirePerm(actor, to === 'SUSPENDED' ? 'commission.suspend' : 'commission.revoke');
    const adminId = actor.id;
    const commission = await this.prisma.sheriffCommission.findUnique({ where: { id: commissionId } });
    if (!commission) throw new NotFoundException('Commission not found');
    // Revocation is permanent — countersigned when second-review is on.
    if (to === 'REVOKED') await this.assertSecondReviewer(actor, reviewerId, [commission.appointedById]);
    if (!['ACTIVE', 'SUSPENDED'].includes(commission.status) || commission.status === to) {
      throw new ConflictException(`Commission cannot move from ${commission.status} to ${to}`);
    }
    if (to === 'SUSPENDED' && commission.status !== 'ACTIVE') {
      throw new ConflictException('Only an active commission can be suspended');
    }
    const updated = await this.prisma.sheriffCommission.update({
      where: { id: commissionId },
      data: {
        status: to,
        ...(to === 'REVOKED'
          ? { revokedById: adminId, revokedAt: new Date(), revokeReason: reason }
          : { suspendedById: adminId, suspendedAt: new Date(), suspendReason: reason }),
      },
    });
    await this.audit(adminId, `governance.commission_${to.toLowerCase()}`, commissionId, {
      userId: commission.userId, reason, reviewerId: reviewerId ?? null,
    });
    if (to === 'REVOKED') {
      // Terminal — the full end ritual: case handback + holder + succession.
      await this.finishCommissionEnd(adminId, commission, 'REVOKED', { reason, reviewerId });
    } else {
      // Suspension blocks actions but isn't an end — no succession trigger.
      await this.emit('governance.commission_suspended', commissionId, {
        audience: 'users', userIds: [commission.userId],
        title: 'Sheriff commission suspended',
        body: `Your sheriff commission was suspended. ${reason}`,
        targetType: 'COMMISSION', targetId: commissionId,
        key: 'gov:commission-suspended',
      });
    }
    return { commission: updated };
  }

  async decideChallenge(
    actor: ElectoralActor, challengeId: string,
    input: { upheld: boolean; note?: string; reviewerId?: string },
  ) {
    this.requirePerm(actor, 'election.dispute');
    const adminId = actor.id;
    const challenge = await this.prisma.electionChallenge.findUnique({
      where: { id: challengeId },
      include: { election: true },
    });
    if (!challenge) throw new NotFoundException('Challenge not found');
    if (challenge.status !== 'OPEN') throw new ConflictException('Challenge is already decided');
    // Upholding a challenge voids the election — sensitive; countersigned.
    if (input.upheld) {
      await this.assertSecondReviewer(actor, input.reviewerId, [challenge.election.createdById]);
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.electionChallenge.update({
        where: { id: challengeId },
        data: {
          status: input.upheld ? 'UPHELD' : 'REJECTED',
          decisionById: adminId, decisionNote: input.note, decidedAt: now,
        },
      });
      await tx.communityElection.update({
        where: { id: challenge.electionId },
        data: input.upheld
          ? { status: 'CANCELLED', cancelledReason: `Challenge upheld${input.note ? `: ${input.note}` : ''}` }
          : { status: 'TALLYING' },
      });
    });
    await this.audit(adminId, `governance.challenge_${input.upheld ? 'upheld' : 'rejected'}`,
      challenge.electionId, { challengeId, note: input.note, reviewerId: input.reviewerId ?? null });
    await this.emit('governance.challenge_decided', challenge.electionId, {
      audience: 'users', userIds: [challenge.challengerId],
      title: `Challenge ${input.upheld ? 'upheld' : 'rejected'}`,
      body: `Your election challenge was ${input.upheld ? 'upheld — the election was cancelled' : 'rejected — tallying resumes'}.`,
      targetType: 'ELECTION', targetId: challenge.electionId,
      key: `gov:challenge-decided:${challengeId}`,
    });
    return { upheld: input.upheld };
  }

  async listCommissions(query: {
    status?: string; countryId?: string; adminAreaId?: string;
    localityId?: string; take?: number; cursor?: string;
  }) {
    const take = Math.min(query.take ?? 20, 50);
    const items = await this.prisma.sheriffCommission.findMany({
      where: {
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.countryId ? { countryId: query.countryId } : {}),
        ...(query.adminAreaId ? { adminAreaId: query.adminAreaId } : {}),
        ...(query.localityId ? { localityId: query.localityId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        user: { select: { handle: true, profile: { select: { displayName: true } } } },
        election: { select: { id: true, certifiedAt: true } },
      },
    });
    const nextCursor = items.length > take ? items[take - 1].id : null;
    return { items: items.slice(0, take), nextCursor };
  }

  async listChallenges(status?: 'OPEN' | 'UPHELD' | 'REJECTED') {
    return this.prisma.electionChallenge.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        challenger: { select: { handle: true } },
        election: { select: { id: true, level: true, status: true } },
      },
    });
  }

  // ------------------------------------------------------- internals

  /** Shared public serialization — geo names resolved, internals stripped. */
  private publicElection(e: CommunityElection & {
    country?: { name: string; iso2: string } | null;
    adminArea?: { name: string } | null;
    locality?: { name: string } | null;
  }) {
    return {
      id: e.id, level: e.level, status: e.status, seats: e.seats,
      kind: e.kind,
      name: e.name, description: e.description,
      countryId: e.countryId, adminAreaId: e.adminAreaId, localityId: e.localityId,
      country: e.country?.name ?? null, countryIso: e.country?.iso2 ?? null,
      adminArea: e.adminArea?.name ?? null, locality: e.locality?.name ?? null,
      nominationsOpenAt: e.nominationsOpenAt, nominationsCloseAt: e.nominationsCloseAt,
      votingOpenAt: e.votingOpenAt, votingCloseAt: e.votingCloseAt,
      certifiedAt: e.certifiedAt, cancelledReason: e.cancelledReason,
      resultRef: e.resultRef,
      // Preliminary-result transparency — anyone can recompute the digest.
      tally: (() => {
        const s = e.tallySnapshot as TallySnapshot | null;
        return s && typeof s === 'object' && 'counts' in s
          ? {
              version: s.version, computedAt: s.computedAt,
              turnout: s.turnout, digest: s.digest,
            }
          : null;
      })(),
      // The published rulebook — public by charter (transparency).
      votingMethod: e.votingMethod, minParticipation: e.minParticipation,
      tieBreak: e.tieBreak, termDays: e.termDays,
      challengeWindowHours: e.challengeWindowHours, challengesCloseAt: e.challengesCloseAt,
      voterRules: e.voterRules, candidateRules: e.candidateRules,
      publishedAt: e.publishedAt,
      createdAt: e.createdAt,
    };
  }

  /** Live recount — the independent count verification compares against. */
  async recount(electionId: string): Promise<Record<string, number>> {
    const election = await this.prisma.communityElection.findUnique({
      where: { id: electionId }, select: { kind: true },
    });
    if (election?.kind === 'RECALL') {
      // Recall ballots key on the choice — 'RECALL'/'RETAIN' — there is
      // no candidacy dimension.
      const grouped = await this.prisma.electionBallot.groupBy({
        by: ['recallChoice'], where: { electionId }, _count: { _all: true },
      });
      return Object.fromEntries(
        grouped.filter((g) => g.recallChoice).map((g) => [g.recallChoice!, g._count._all]),
      );
    }
    const grouped = await this.prisma.electionBallot.groupBy({
      by: ['candidacyId'], where: { electionId }, _count: { _all: true },
    });
    return Object.fromEntries(
      grouped.filter((g) => g.candidacyId).map((g) => [g.candidacyId!, g._count._all]),
    );
  }

  /**
   * Canonical tally digest — sha256 over a stable serialization
   * (election id + voting close + version + sorted counts). Any drift
   * between the frozen snapshot and a recount — or a doctored snapshot —
   * produces a different digest.
   */
  tallyDigest(election: Pick<CommunityElection, 'id' | 'votingCloseAt'>, counts: Record<string, number>): string {
    const canonical = [
      election.id,
      election.votingCloseAt.toISOString(),
      TALLY_VERSION,
      ...Object.keys(counts).sort().map((k) => `${k}:${counts[k]}`),
    ].join('|');
    return createHash('sha256').update(canonical).digest('hex');
  }

  /**
   * The structured, tamper-evident preliminary tally — computed at
   * voting close and frozen into `tallySnapshot` by the sweep.
   */
  async computeTally(election: CommunityElection): Promise<TallySnapshot> {
    const counts = await this.recount(election.id);
    return {
      version: TALLY_VERSION,
      counts,
      turnout: Object.values(counts).reduce((a, b) => a + b, 0),
      computedAt: new Date().toISOString(),
      digest: this.tallyDigest(election, counts),
    };
  }

  /** Normalize a stored snapshot — structured (current) or legacy flat map. */
  snapshotCounts(election: CommunityElection): Record<string, number> | null {
    const s = election.tallySnapshot as (TallySnapshot | Record<string, number>) | null;
    if (!s) return null;
    if (typeof s === 'object' && 'counts' in s) return s.counts as Record<string, number>;
    return s as Record<string, number>;
  }

  /** Ballot counts per candidacy — frozen snapshot preferred, live recount otherwise. */
  async tallyCounts(election: CommunityElection): Promise<Record<string, number>> {
    return this.snapshotCounts(election) ?? this.recount(election.id);
  }

  /**
   * Pre-certification verification — the checklist the spec requires,
   * run against the frozen snapshot and the live tables:
   *  · status is TALLYING
   *  · no OPEN challenge
   *  · snapshot counts match an independent recount
   *  · stored digest recomputes (snapshot un-doctored)
   *  · no duplicate participation rows
   *  · no ballots outside the voting window
   *  · participation quorum met
   * Every check is reported — certification collects the failures.
   */
  async verificationReport(election: CommunityElection, actor?: ElectoralActor) {
    if (actor) this.requirePerm(actor, 'election.tally');
    const checks: { key: string; ok: boolean; detail: string }[] = [];

    checks.push({
      key: 'status', ok: election.status === 'TALLYING',
      detail: election.status === 'TALLYING' ? 'Tally frozen, awaiting certification' : `Election is ${election.status.toLowerCase()}, not tallying`,
    });

    const openChallenges = await this.prisma.electionChallenge.count({
      where: { electionId: election.id, status: 'OPEN' },
    });
    checks.push({
      key: 'challenges', ok: openChallenges === 0,
      detail: openChallenges === 0 ? 'No unresolved challenges' : `${openChallenges} open challenge(s) must be decided first`,
    });

    const snapshot = election.tallySnapshot as TallySnapshot | null;
    const counts = this.snapshotCounts(election) ?? {};
    const live = await this.recount(election.id);
    const drift = Object.keys({ ...counts, ...live })
      .some((k) => (counts[k] ?? 0) !== (live[k] ?? 0));
    checks.push({
      key: 'recount', ok: !drift,
      detail: drift ? 'Snapshot does not match the live recount — possible tampering' : 'Recount matches the frozen snapshot',
    });

    const digestOk = !!snapshot?.digest && snapshot.digest === this.tallyDigest(election, counts);
    checks.push({
      key: 'digest', ok: digestOk,
      detail: digestOk ? `Digest ${snapshot?.digest?.slice(0, 12)}… verified` : 'Stored tally digest does not recompute — snapshot integrity failure',
    });

    const participationGroups = await this.prisma.electionParticipation.groupBy({
      by: ['voterId'], where: { electionId: election.id }, _count: { _all: true },
    });
    const duplicates = participationGroups.filter((g) => g._count._all > 1).length;
    checks.push({
      key: 'participation', ok: duplicates === 0,
      detail: duplicates === 0 ? 'One participation per voter' : `${duplicates} duplicate participation row(s)`,
    });

    const [outsideWindow, forIneligible] = await Promise.all([
      this.prisma.electionBallot.count({
        where: {
          electionId: election.id,
          OR: [
            { createdAt: { lt: election.votingOpenAt } },
            { createdAt: { gte: election.votingCloseAt } },
          ],
        },
      }),
      this.prisma.electionBallot.count({
        where: { electionId: election.id, candidacy: { status: { in: ['REJECTED', 'DISQUALIFIED'] } } },
      }),
    ]);
    const invalid = outsideWindow + forIneligible;
    checks.push({
      key: 'ballots', ok: invalid === 0,
      detail: invalid === 0
        ? 'All ballots inside the window for eligible candidacies'
        : `${invalid} invalid ballot(s) (${outsideWindow} outside window, ${forIneligible} for ineligible candidacies)`,
    });

    const turnout = Object.values(counts).reduce((a, b) => a + b, 0);
    checks.push({
      key: 'quorum', ok: turnout >= election.minParticipation,
      detail: turnout >= election.minParticipation
        ? `Turnout ${turnout} meets the ${election.minParticipation} minimum`
        : `Participation quorum not met — ${turnout}/${election.minParticipation} ballots`,
    });

    return { ok: checks.every((c) => c.ok), checks };
  }

  private async mustElection(id: string) {
    const e = await this.prisma.communityElection.findUnique({ where: { id } });
    if (!e) throw new NotFoundException('Election not found');
    return e;
  }

  /** Raw row for internal/admin verification — the report itself is gated. */
  async getElection(id: string) {
    return this.mustElection(id);
  }

  /**
   * Normalize + verify the geo node server-side — client hints are
   * re-derived: LOCALITY elections inherit the locality's real chain,
   * ADMIN_AREA elections verify the area belongs to the country.
   */
  async validateNode(node: GeoNode): Promise<GeoNode> {
    const country = await this.prisma.country.findUnique({
      where: { id: node.countryId }, select: { id: true },
    });
    if (!country) throw new BadRequestException('Unknown country');
    if (node.level === 'COUNTRY') {
      return { level: 'COUNTRY', countryId: country.id, adminAreaId: null, localityId: null };
    }
    if (node.level === 'ADMIN_AREA') {
      if (!node.adminAreaId) throw new BadRequestException('adminAreaId is required for ADMIN_AREA elections');
      const area = await this.prisma.administrativeArea.findUnique({
        where: { id: node.adminAreaId }, select: { countryId: true },
      });
      if (!area || area.countryId !== country.id) {
        throw new BadRequestException('Admin area does not belong to the country');
      }
      return { level: 'ADMIN_AREA', countryId: country.id, adminAreaId: node.adminAreaId, localityId: null };
    }
    if (!node.localityId) throw new BadRequestException('localityId is required for LOCALITY elections');
    const locality = await this.prisma.locality.findUnique({
      where: { id: node.localityId }, select: { countryId: true, adminAreaId: true },
    });
    if (!locality || locality.countryId !== country.id) {
      throw new BadRequestException('Locality does not belong to the country');
    }
    return { level: 'LOCALITY', countryId: country.id, adminAreaId: locality.adminAreaId, localityId: node.localityId };
  }

  private validateWindows(w: ScheduleInput) {
    const { nominationsOpenAt: no, nominationsCloseAt: nc, votingOpenAt: vo, votingCloseAt: vc } = w;
    if (!(no < nc)) throw new BadRequestException('Nominations must open before they close');
    if (!(nc <= vo)) throw new BadRequestException('Voting cannot open before nominations close');
    if (!(vo < vc)) throw new BadRequestException('Voting must open before it closes');
    if (vc <= new Date()) throw new BadRequestException('Voting close must be in the future');
  }

  /** Election-design validation — the configured rules must be internally sane. */
  private validateConfig(input: ScheduleInput) {
    if (input.minParticipation !== undefined && (input.minParticipation < 0 || !Number.isInteger(input.minParticipation))) {
      throw new BadRequestException('minParticipation must be a non-negative integer');
    }
    if (input.termDays !== undefined && input.termDays !== null &&
        (!Number.isInteger(input.termDays) || input.termDays < 7 || input.termDays > 730)) {
      throw new BadRequestException('termDays must be between 7 and 730');
    }
    if (input.challengeWindowHours !== undefined &&
        (!Number.isInteger(input.challengeWindowHours) || input.challengeWindowHours < 1 || input.challengeWindowHours > 24 * 30)) {
      throw new BadRequestException('challengeWindowHours must be between 1 and 720');
    }
    for (const rules of [input.voterRules, input.candidateRules]) {
      if (rules?.minAccountAgeDays !== undefined &&
          (!Number.isInteger(rules.minAccountAgeDays) || rules.minAccountAgeDays < 0)) {
        throw new BadRequestException('Eligibility minAccountAgeDays must be a non-negative integer');
      }
    }
  }

  /** Challenges stay open for `challengeWindowHours` after the tally freeze. */
  private challengeDeadline(input: Pick<ScheduleInput, 'votingCloseAt' | 'challengeWindowHours'>): Date {
    return new Date(input.votingCloseAt.getTime() + (input.challengeWindowHours ?? 48) * 3600e3);
  }

  /**
   * Franchise: ACTIVE account, minimum age, no ALL_WRITE restriction, and
   * residency inside the election's jurisdiction. Staff may vote; they
   * may not run (assertCandidateEligible). Per-election voterRules can
   * tighten (never loosen) the global floor.
   */
  private async assertVoterEligible(userId: string, node: GeoNode & { voterRules?: unknown }): Promise<Jurisdiction> {
    const rules = (node.voterRules ?? {}) as EligibilityRules;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, createdAt: true },
    });
    if (!user || user.status !== 'ACTIVE') throw new ForbiddenException('Account is not eligible to vote');
    const minAgeDays = Math.max(
      await this.configInt('governance.minAccountAgeDays', DEFAULT_MIN_ACCOUNT_AGE_DAYS),
      rules.minAccountAgeDays ?? 0,
    );
    if (Date.now() - user.createdAt.getTime() < minAgeDays * DAY_MS) {
      throw new ForbiddenException(`Accounts must be at least ${minAgeDays} days old to vote`);
    }
    if (rules.requireVerifiedResidency) {
      const profile = await this.prisma.userProfile.findUnique({
        where: { userId }, select: { residencyVerified: true },
      });
      if (!profile?.residencyVerified) {
        throw new ForbiddenException('This election requires verified residency');
      }
    }
    const restriction = await this.prisma.userRestriction.findFirst({
      where: {
        userId, kind: 'ALL_WRITE', liftedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (restriction) throw new ForbiddenException('Account restrictions prevent participation');
    const jurisdiction = await this.governance.resolveUserJurisdiction(userId);
    if (!jurisdiction || !(await this.governance.nodeCovers(node, jurisdiction))) {
      throw new ForbiddenException('Your residency is outside this election’s jurisdiction');
    }
    return jurisdiction;
  }

  /** Candidates: voters + plain USER role + no live commission + candidateRules. */
  private async assertCandidateEligible(userId: string, node: GeoNode & { voterRules?: unknown; candidateRules?: unknown }) {
    const rules = (node.candidateRules ?? {}) as EligibilityRules;
    const user = await this.prisma.user.findUnique({
      where: { id: userId }, select: { role: true, createdAt: true },
    });
    if (!user) throw new ForbiddenException('Account not found');
    if (user.role !== 'USER') {
      throw new ForbiddenException('Staff accounts cannot stand for sheriff elections');
    }
    if (rules.minAccountAgeDays !== undefined &&
        Date.now() - user.createdAt.getTime() < rules.minAccountAgeDays * DAY_MS) {
      throw new ForbiddenException(`Candidates must hold accounts at least ${rules.minAccountAgeDays} days old`);
    }
    const active = await this.governance.activeCommissions(userId);
    if (active.length) {
      throw new ForbiddenException('Serving sheriffs cannot stand in another election');
    }
    await this.assertVoterEligible(userId, node);
  }

  private async configInt(key: string, fallback: number): Promise<number> {
    const row = await this.prisma.platformConfig.findUnique({ where: { key }, select: { value: true } });
    const v = row?.value;
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  }

  private async configBool(key: string, fallback: boolean): Promise<boolean> {
    const row = await this.prisma.platformConfig.findUnique({ where: { key }, select: { value: true } });
    return typeof row?.value === 'boolean' ? row.value : fallback;
  }

  private async nodeLabel(node: GeoNode): Promise<string> {
    if (node.level === 'LOCALITY' && node.localityId) {
      const l = await this.prisma.locality.findUnique({ where: { id: node.localityId }, select: { name: true } });
      if (l) return l.name;
    }
    if (node.level === 'ADMIN_AREA' && node.adminAreaId) {
      const a = await this.prisma.administrativeArea.findUnique({ where: { id: node.adminAreaId }, select: { name: true } });
      if (a) return a.name;
    }
    const c = await this.prisma.country.findUnique({ where: { id: node.countryId }, select: { name: true } });
    return c?.name ?? 'this community';
  }

  /** Users following this node (any follow depth) — capped fan-out. */
  private async followersOf(node: GeoNode): Promise<{ userId: string }[]> {
    const rows = await this.prisma.geoFollow.findMany({
      where: {
        OR: [
          { countryId: node.countryId },
          ...(node.adminAreaId ? [{ adminAreaId: node.adminAreaId }] : []),
          ...(node.localityId ? [{ localityId: node.localityId }] : []),
        ],
      },
      select: { userId: true }, distinct: ['userId'], take: NOTIFY_FANOUT_CAP,
    });
    return rows;
  }

  /**
   * Transactional-outbox emit (PROMPT 19) — governance lifecycle events
   * ride outbox_events to the relay, which fans out via the dispatcher
   * with retry + prefs/quiet-hours/dedupe. A failed emit never breaks
   * the state change it announced.
   */
  private async emit(eventType: string, aggregateId: string, payload: Record<string, unknown>) {
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'GOVERNANCE', aggregateId, eventType,
        payload: payload as Prisma.InputJsonValue,
      },
    }).catch(() => undefined);
  }

  private async notifyFollowers(
    eventType: string, node: GeoNode & { id?: string }, title: string, body: string, dedupeKey: string,
  ) {
    await this.emit(eventType, node.id ?? node.countryId, {
      audience: 'followers',
      node: {
        countryId: node.countryId,
        adminAreaId: node.adminAreaId ?? null,
        localityId: node.localityId ?? null,
      },
      title, body, key: dedupeKey,
      ...(node.id ? { targetType: 'ELECTION', targetId: node.id } : {}),
    });
  }

  private async notifyElectoralAdmins(subjectId: string, title: string, body: string, dedupeKey: string) {
    await this.emit('governance.admin_alarm', subjectId, {
      audience: 'electoral_admins', title, body, key: dedupeKey,
      targetType: 'ELECTION', targetId: subjectId,
    });
  }

  private async audit(actorId: string | null, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    await this.prisma.auditLog.create({
      data: { actorId, action, targetType: 'ELECTION', targetId, metadata },
    });
  }
}
