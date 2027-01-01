import {
  BadRequestException, ConflictException, ForbiddenException,
  Injectable, NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type {
  ComplaintStatus, JurisdictionLevel, RecallPetitionStatus,
  SheriffCommission, SheriffComplaintCategory, UserRole,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ELECTORAL } from '../../common/auth/staff-roles';
import { GovernanceService } from './governance.service';
import { SHERIFF_OVERSIGHT } from './governance.policy';

const DAY_MS = 864e5;

/** Complaint outcomes a reviewer may issue. */
const COMPLAINT_OUTCOMES = ['SUBSTANTIATED', 'DISMISSED', 'ESCALATED'] as const;
type ComplaintOutcome = (typeof COMPLAINT_OUTCOMES)[number];

export interface OversightActor {
  id: string;
  role: UserRole;
}

/**
 * Sheriff accountability (PROMPT 16) — complaints with independent
 * investigation, community recall petitions, and the suspension review
 * procedure. Recall elections themselves run through the existing
 * election machinery (ElectionsService branches on kind=RECALL); this
 * service owns the petition that qualifies one.
 *
 * Confidentiality: the accused never sees complainant identity or
 * evidence — investigation material stays reviewer-side. Independence:
 * a reviewer/decider can never be the complainant or the accused.
 */
@Injectable()
export class AccountabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly governance: GovernanceService,
  ) {}

  // ------------------------------------------------------- complaints

  /**
   * File a complaint against a sheriff commission. Any member may file;
   * the accused cannot complain about themselves, and one open complaint
   * per (complainant, commission, category) prevents report-bombing.
   */
  async fileComplaint(
    userId: string,
    input: { commissionId: string; category: SheriffComplaintCategory; description: string; evidence?: string },
  ) {
    const commission = await this.prisma.sheriffCommission.findUnique({
      where: { id: input.commissionId },
      select: {
        id: true, userId: true, status: true, commissionRef: true,
        level: true, countryId: true, adminAreaId: true, localityId: true,
      },
    });
    if (!commission) throw new NotFoundException('Commission not found');
    if (commission.userId === userId) {
      throw new BadRequestException('You cannot file a complaint against your own commission');
    }
    const open = await this.prisma.sheriffComplaint.findFirst({
      where: {
        complainantId: userId, commissionId: commission.id, category: input.category,
        status: { in: ['FILED', 'UNDER_REVIEW', 'AWAITING_RESPONSE'] },
      },
      select: { id: true },
    });
    if (open) throw new ConflictException('You already have an open complaint of this category against this sheriff');

    const complaint = await this.prisma.sheriffComplaint.create({
      data: {
        complaintRef: `OI-K-${randomBytes(4).toString('hex').toUpperCase()}`,
        complainantId: userId,
        commissionId: commission.id,
        level: commission.level, countryId: commission.countryId,
        adminAreaId: commission.adminAreaId, localityId: commission.localityId,
        category: input.category,
        description: input.description,
        evidence: input.evidence ?? null,
      },
    });
    await this.audit(userId, 'governance.complaint_filed', complaint.id, {
      complaintRef: complaint.complaintRef, commissionId: commission.id,
      category: input.category,
    });
    await this.notifyElectoralAdmins(
      complaint.id, 'Sheriff complaint filed',
      `Complaint ${complaint.complaintRef} (${input.category.toLowerCase().replace(/_/g, ' ')}) was filed against commission ${commission.commissionRef ?? commission.id}.`,
      `gov:complaint:${complaint.id}`,
    );
    return { complaint: this.publicComplaint(complaint) };
  }

  /** The complainant's own complaint trail — full detail, it's theirs. */
  async myComplaints(userId: string) {
    const items = await this.prisma.sheriffComplaint.findMany({
      where: { complainantId: userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        commission: {
          select: {
            commissionRef: true, level: true,
            user: { select: { handle: true, profile: { select: { displayName: true } } } },
          },
        },
        reviewer: { select: { handle: true } },
      },
    });
    return { items: items.map((c) => ({ ...this.publicComplaint(c), commission: c.commission, reviewer: c.reviewer?.handle ?? null })) };
  }

  /**
   * The accused's view — complaints against commissions the caller holds.
   * Structural confidentiality: complainant identity and evidence are
   * never selected; the response channel opens only when a reviewer
   * asks (AWAITING_RESPONSE).
   */
  async complaintsAgainstMe(userId: string) {
    const items = await this.prisma.sheriffComplaint.findMany({
      where: { commission: { userId } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true, complaintRef: true, commissionId: true, level: true,
        category: true, description: true, status: true,
        accusedResponse: true, respondedAt: true,
        decision: true, decisionNote: true, decidedAt: true, createdAt: true,
      },
    });
    return { items };
  }

  /** The accused answers — only while the reviewer has opened the channel. */
  async respondToComplaint(userId: string, complaintId: string, response: string) {
    const complaint = await this.prisma.sheriffComplaint.findUnique({
      where: { id: complaintId },
      include: { commission: { select: { userId: true } } },
    });
    if (!complaint || complaint.commission.userId !== userId) {
      throw new NotFoundException('Complaint not found');
    }
    if (complaint.status !== 'AWAITING_RESPONSE') {
      throw new ConflictException('This complaint is not awaiting your response');
    }
    const updated = await this.prisma.sheriffComplaint.update({
      where: { id: complaintId },
      data: { accusedResponse: response, respondedAt: new Date(), status: 'UNDER_REVIEW' },
    });
    await this.audit(userId, 'governance.complaint_responded', complaintId, {
      complaintRef: complaint.complaintRef,
    });
    if (complaint.reviewerId) {
      await this.emit('governance.complaint_responded', complaintId, {
        audience: 'users', userIds: [complaint.reviewerId],
        title: 'Sheriff responded to complaint',
        body: `The accused sheriff responded on complaint ${complaint.complaintRef}.`,
        key: 'gov:complaint-response', targetType: 'ELECTION', targetId: complaintId,
      });
    }
    return { complaint: updated };
  }

  /** Oversight queue — full case file incl. evidence (reviewer-side only). */
  async listComplaints(query: { status?: ComplaintStatus; commissionId?: string; take?: number }) {
    return this.prisma.sheriffComplaint.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.commissionId ? { commissionId: query.commissionId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(query.take ?? 50, 100),
      include: {
        complainant: { select: { handle: true } },
        reviewer: { select: { handle: true } },
        commission: {
          select: {
            commissionRef: true, status: true, level: true,
            user: { select: { handle: true, profile: { select: { displayName: true } } } },
          },
        },
      },
    });
  }

  /**
   * Claim a complaint for review — independence is enforced here: the
   * reviewer may never be the complainant or the accused.
   */
  async claimComplaint(actor: OversightActor, complaintId: string) {
    const complaint = await this.mustComplaint(complaintId);
    await this.assertIndependentReviewer(actor, complaint);
    if (['SUBSTANTIATED', 'DISMISSED'].includes(complaint.status)) {
      throw new ConflictException('This complaint is already decided');
    }
    if (complaint.reviewerId && complaint.reviewerId !== actor.id) {
      throw new ConflictException('Another reviewer has claimed this complaint');
    }
    const updated = await this.prisma.sheriffComplaint.update({
      where: { id: complaintId },
      data: { reviewerId: actor.id, status: 'UNDER_REVIEW' },
    });
    await this.audit(actor.id, 'governance.complaint_claimed', complaintId, {
      complaintRef: complaint.complaintRef,
    });
    return { complaint: updated };
  }

  /** Open the accused's response channel — an investigative step, not a verdict. */
  async requestResponse(actor: OversightActor, complaintId: string) {
    const complaint = await this.mustComplaint(complaintId);
    await this.assertIndependentReviewer(actor, complaint);
    if (!['FILED', 'UNDER_REVIEW'].includes(complaint.status)) {
      throw new ConflictException(`Cannot request a response while the complaint is ${complaint.status.toLowerCase()}`);
    }
    const updated = await this.prisma.sheriffComplaint.update({
      where: { id: complaintId },
      data: {
        reviewerId: complaint.reviewerId ?? actor.id,
        status: 'AWAITING_RESPONSE',
      },
    });
    await this.audit(actor.id, 'governance.complaint_response_requested', complaintId, {
      complaintRef: complaint.complaintRef,
    });
    await this.emit('governance.complaint_response_requested', complaintId, {
      audience: 'users', userIds: [complaint.commission.userId],
      title: 'Response requested on a sheriff complaint',
      body: `A reviewer is investigating complaint ${complaint.complaintRef} against your commission and has requested your account.`,
      key: 'gov:complaint-ask', targetType: 'ELECTION', targetId: complaintId,
    });
    return { complaint: updated };
  }

  /**
   * Decide a complaint. Independence re-verified at decision time — the
   * accused can never decide their own complaint and the complainant can
   * never judge their own filing. SUBSTANTIATED/ESCALATED leaves the
   * commission standing; suspension/revocation is a separate admin act.
   */
  async decideComplaint(
    actor: OversightActor, complaintId: string,
    input: { outcome: ComplaintOutcome; note?: string },
  ) {
    const complaint = await this.mustComplaint(complaintId);
    await this.assertIndependentReviewer(actor, complaint);
    if (['SUBSTANTIATED', 'DISMISSED'].includes(complaint.status)) {
      throw new ConflictException('This complaint is already decided');
    }
    if (!input.note?.trim()) {
      throw new BadRequestException('A decision note is required — the finding must be explained');
    }
    const now = new Date();
    const updated = await this.prisma.sheriffComplaint.update({
      where: { id: complaintId },
      data: {
        reviewerId: complaint.reviewerId ?? actor.id,
        status: input.outcome,
        decision: input.outcome,
        decisionNote: input.note,
        decidedAt: now,
      },
    });
    await this.audit(actor.id, 'governance.complaint_decided', complaintId, {
      complaintRef: complaint.complaintRef, outcome: input.outcome,
      commissionId: complaint.commissionId,
    });
    // Both parties hear the outcome; complainant material stays confidential.
    await this.emit('governance.complaint_decided', complaintId, {
      audience: 'users', userIds: [complaint.complainantId, complaint.commission.userId],
      title: `Sheriff complaint ${input.outcome.toLowerCase().replace(/_/g, ' ')}`,
      body: `Complaint ${complaint.complaintRef} was decided: ${input.outcome.toLowerCase().replace(/_/g, ' ')}.`,
      key: 'gov:complaint-decided', targetType: 'ELECTION', targetId: complaintId,
    });
    if (input.outcome !== 'DISMISSED') {
      await this.notifyElectoralAdmins(
        complaintId, 'Sheriff complaint substantiated',
        `Complaint ${complaint.complaintRef} was ${input.outcome.toLowerCase().replace(/_/g, ' ')} — review commission ${complaint.commission.commissionRef ?? complaint.commissionId}.`,
        `gov:complaint-substantiated:${complaintId}`,
      );
    }
    return { complaint: updated };
  }

  // ---------------------------------------------------------- recall

  /**
   * Open a recall petition against an ACTIVE, non-caretaker commission.
   * The initiator must clear the same voter floor as an election —
   * the electorate is the petition's jurisdiction snapshot. Threshold
   * and window resolve from charter/election config at creation and are
   * frozen on the petition row.
   */
  async openPetition(userId: string, input: { commissionId: string; reason: string }) {
    const commission = await this.prisma.sheriffCommission.findUnique({
      where: { id: input.commissionId },
      select: {
        id: true, userId: true, status: true, isCaretaker: true,
        termEndsAt: true, commissionRef: true,
        level: true, countryId: true, adminAreaId: true, localityId: true,
      },
    });
    if (!commission) throw new NotFoundException('Commission not found');
    if (commission.status !== 'ACTIVE' || commission.termEndsAt <= new Date()) {
      throw new ConflictException('Only an active commission can be recalled');
    }
    if (commission.isCaretaker) {
      throw new BadRequestException('Caretaker commissions are recalled by administrative review, not petition');
    }
    if (commission.userId === userId) {
      throw new BadRequestException('You cannot petition to recall your own commission');
    }
    const node: JurisdictionNode = {
      level: commission.level, countryId: commission.countryId,
      adminAreaId: commission.adminAreaId, localityId: commission.localityId,
    };
    await this.assertPetitionEligible(userId, node);
    const live = await this.prisma.recallPetition.findFirst({
      where: { commissionId: commission.id, status: { in: ['COLLECTING', 'QUALIFIED'] } },
      select: { id: true, petitionRef: true },
    });
    if (live) throw new ConflictException(`A recall petition (${live.petitionRef}) is already live for this commission`);

    const threshold = await this.configInt('governance.recallPetitionThreshold', 25);
    const windowDays = await this.configInt('governance.recallPetitionDays', 21);
    const closesAt = new Date(Date.now() + windowDays * DAY_MS);
    const petition = await this.prisma.recallPetition.create({
      data: {
        petitionRef: `OI-P-${randomBytes(4).toString('hex').toUpperCase()}`,
        commissionId: commission.id,
        initiatorId: userId,
        level: commission.level, countryId: commission.countryId,
        adminAreaId: commission.adminAreaId, localityId: commission.localityId,
        reason: input.reason,
        threshold, closesAt,
        // The initiator's signature counts — the petition IS their vote.
        signatures: { create: { signerId: userId } },
      },
      include: { _count: { select: { signatures: true } } },
    });
    await this.audit(userId, 'governance.recall_petition_opened', petition.id, {
      petitionRef: petition.petitionRef, commissionId: commission.id,
      threshold, closesAt: closesAt.toISOString(),
    });
    if (petition._count.signatures >= threshold) {
      await this.qualify(userId, petition.id);
    }
    return { petition };
  }

  /**
   * Sign a petition — per-signer election-voter eligibility, one
   * signature per member (DB unique), the accused may not sign their
   * own recall petition. Qualification schedules the recall election
   * inside this same flow.
   */
  async signPetition(userId: string, petitionId: string) {
    const petition = await this.prisma.recallPetition.findUnique({
      where: { id: petitionId },
      include: { commission: { select: { userId: true, status: true } }, _count: { select: { signatures: true } } },
    });
    if (!petition) throw new NotFoundException('Petition not found');
    if (petition.status !== 'COLLECTING' || petition.closesAt <= new Date()) {
      throw new ConflictException('This petition is no longer collecting signatures');
    }
    if (petition.commission.userId === userId) {
      throw new ForbiddenException('The accused sheriff may not sign their own recall petition');
    }
    await this.assertPetitionEligible(userId, petition);
    try {
      await this.prisma.recallSignature.create({ data: { petitionId, signerId: userId } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('You have already signed this petition');
      }
      throw e;
    }
    await this.audit(userId, 'governance.recall_signed', petitionId, {
      petitionRef: petition.petitionRef,
    });
    const count = petition._count.signatures + 1;
    if (count >= petition.threshold) {
      await this.qualify(userId, petitionId);
      return { signed: true, signatureCount: count, qualified: true };
    }
    return { signed: true, signatureCount: count, qualified: false };
  }

  /** Public petition register — signature count, never signer identities. */
  async listPetitions(query: {
    status?: RecallPetitionStatus; commissionId?: string;
    countryId?: string; adminAreaId?: string; localityId?: string;
  }) {
    const items = await this.prisma.recallPetition.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.commissionId ? { commissionId: query.commissionId } : {}),
        ...(query.countryId ? { countryId: query.countryId } : {}),
        ...(query.adminAreaId ? { adminAreaId: query.adminAreaId } : {}),
        ...(query.localityId ? { localityId: query.localityId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        _count: { select: { signatures: true } },
        commission: {
          select: {
            commissionRef: true, level: true,
            user: { select: { handle: true, profile: { select: { displayName: true } } } },
          },
        },
        election: { select: { id: true, status: true } },
      },
    });
    return {
      items: items.map((p) => ({
        id: p.id, petitionRef: p.petitionRef, level: p.level,
        status: p.status, reason: p.reason, threshold: p.threshold,
        signatureCount: p._count.signatures,
        opensAt: p.opensAt, closesAt: p.closesAt, qualifiedAt: p.qualifiedAt,
        commission: p.commission, election: p.election,
        createdAt: p.createdAt,
      })),
    };
  }

  async getPetition(id: string, viewerId?: string) {
    const p = await this.prisma.recallPetition.findUnique({
      where: { id },
      include: {
        _count: { select: { signatures: true } },
        commission: {
          select: {
            commissionRef: true, level: true, status: true,
            user: { select: { handle: true, profile: { select: { displayName: true } } } },
          },
        },
        election: { select: { id: true, status: true, votingOpenAt: true, votingCloseAt: true } },
      },
    });
    if (!p) throw new NotFoundException('Petition not found');
    const signed = viewerId
      ? !!(await this.prisma.recallSignature.findUnique({
          where: { petitionId_signerId: { petitionId: id, signerId: viewerId } }, select: { id: true },
        }))
      : false;
    return {
      id: p.id, petitionRef: p.petitionRef, level: p.level, status: p.status,
      reason: p.reason, threshold: p.threshold, signatureCount: p._count.signatures,
      opensAt: p.opensAt, closesAt: p.closesAt, qualifiedAt: p.qualifiedAt,
      commission: p.commission, election: p.election, viewerSigned: signed,
      createdAt: p.createdAt,
    };
  }

  /**
   * Threshold reached → the recall election schedules itself. This is
   * the ONLY way a RECALL election comes into existence — electoral
   * admins cannot conjure one via schedule(). The election inherits the
   * petition's jurisdiction snapshot verbatim and is born published:
   * the community's mandate needs no admin announcement.
   */
  private async qualify(actorId: string, petitionId: string) {
    const petition = await this.prisma.recallPetition.findUnique({ where: { id: petitionId } });
    if (!petition || petition.status !== 'COLLECTING') return;
    const openDelay = await this.configInt('governance.recallVotingOpenDelayHours', 24);
    const votingDays = await this.configInt('governance.recallVotingDays', 7);
    const now = new Date();
    const votingOpenAt = new Date(now.getTime() + openDelay * 3600e3);
    const votingCloseAt = new Date(votingOpenAt.getTime() + votingDays * DAY_MS);
    const minParticipation = await this.configInt('governance.recallMinParticipation', 0);
    await this.prisma.$transaction(async (tx) => {
      // Guarded transition — a concurrent qualifying signature loses.
      const moved = await tx.recallPetition.updateMany({
        where: { id: petitionId, status: 'COLLECTING' },
        data: { status: 'QUALIFIED', qualifiedAt: now },
      });
      if (moved.count === 0) return;
      await tx.communityElection.create({
        data: {
          kind: 'RECALL',
          recallPetitionId: petitionId,
          level: petition.level, countryId: petition.countryId,
          adminAreaId: petition.adminAreaId, localityId: petition.localityId,
          name: 'Sheriff recall vote',
          description: `Community recall of a sheriff commission — petition ${petition.petitionRef}.`,
          nominationsOpenAt: now,
          nominationsCloseAt: votingOpenAt,
          votingOpenAt, votingCloseAt,
          challengesCloseAt: new Date(votingCloseAt.getTime() + 48 * 3600e3),
          minParticipation,
          createdById: petition.initiatorId,
          // The "creator" is the petition initiator — a community member,
          // not an electoral administrator — so the admin recusal doesn't
          // apply: they keep their vote in the recall they started.
          voterRules: { allowCreatorVote: true },
          publishedAt: now,
        },
      });
    });
    await this.audit(actorId, 'governance.recall_qualified', petitionId, {
      petitionRef: petition.petitionRef, threshold: petition.threshold,
      votingOpenAt: votingOpenAt.toISOString(), votingCloseAt: votingCloseAt.toISOString(),
    });
    await this.notifyElectoralAdmins(
      petitionId, 'Recall petition qualified — recall election scheduled',
      `Petition ${petition.petitionRef} reached its threshold; a recall vote opens ${votingOpenAt.toDateString()}.`,
      `gov:recall-qualified:${petitionId}`,
    );
    await this.emit('governance.recall_petition_qualified', petitionId, {
      audience: 'followers',
      node: {
        countryId: petition.countryId,
        adminAreaId: petition.adminAreaId ?? null,
        localityId: petition.localityId ?? null,
      },
      title: 'Recall petition qualified',
      body: `Recall petition ${petition.petitionRef} reached its threshold — a recall vote opens ${votingOpenAt.toDateString()}.`,
      key: 'gov:recall-qualified', targetType: 'ELECTION', targetId: petitionId,
    });
  }

  /**
   * Sweep hook — lapse petitions whose signature window closed below
   * threshold. Called from GovernanceSweepService.
   */
  async lapseDuePetitions(now = new Date()) {
    const due = await this.prisma.recallPetition.findMany({
      where: { status: 'COLLECTING', closesAt: { lte: now } },
      select: { id: true, petitionRef: true, threshold: true, initiatorId: true, _count: { select: { signatures: true } } },
      take: 100,
    });
    for (const p of due) {
      const moved = await this.prisma.recallPetition.updateMany({
        where: { id: p.id, status: 'COLLECTING' },
        data: { status: 'LAPSED' },
      });
      if (moved.count === 0) continue;
      await this.audit(null, 'governance.recall_petition_lapsed', p.id, {
        petitionRef: p.petitionRef, signatures: p._count.signatures, threshold: p.threshold,
      });
      await this.emit('governance.recall_petition_lapsed', p.id, {
        audience: 'users', userIds: [p.initiatorId],
        title: 'Recall petition lapsed',
        body: `Petition ${p.petitionRef} closed at ${p._count.signatures}/${p.threshold} signatures — below the threshold, no recall vote was scheduled.`,
        key: 'gov:recall-lapsed', targetType: 'ELECTION', targetId: p.id,
      });
    }
    return due.length;
  }

  // ---------------------------------------------- suspension review

  /**
   * Suspension review — the defined procedure the prompt requires.
   * A suspended commission gets an independent look: the reviewer must
   * NOT be the suspender (you never review your own intervention).
   * REINSTATED restores authority; UPHELD keeps the suspension.
   */
  async reviewSuspension(
    actor: OversightActor, commissionId: string,
    input: { outcome: 'REINSTATED' | 'UPHELD'; note?: string },
  ) {
    this.requireOversight(actor);
    const commission = await this.prisma.sheriffCommission.findUnique({
      where: { id: commissionId },
      select: {
        id: true, userId: true, status: true, suspendedById: true,
        suspendReason: true, termEndsAt: true, commissionRef: true,
      },
    });
    if (!commission) throw new NotFoundException('Commission not found');
    if (commission.status !== 'SUSPENDED') {
      throw new ConflictException('Only a suspended commission can be reviewed');
    }
    if (commission.suspendedById === actor.id) {
      throw new ForbiddenException('The suspender cannot review their own suspension');
    }
    const reinstated = input.outcome === 'REINSTATED';
    if (reinstated && commission.termEndsAt <= new Date()) {
      throw new ConflictException('The commission term has expired — reinstatement is impossible');
    }
    const updated = await this.prisma.sheriffCommission.update({
      where: { id: commissionId },
      data: reinstated ? { status: 'ACTIVE' } : {},
    });
    await this.audit(actor.id, 'governance.suspension_reviewed', commissionId, {
      outcome: input.outcome, note: input.note ?? null,
      suspendedById: commission.suspendedById, suspendReason: commission.suspendReason,
    });
    await this.emit('governance.suspension_reviewed', commissionId, {
      audience: 'users', userIds: [commission.userId],
      title: `Suspension review: ${input.outcome.toLowerCase()}`,
      body: reinstated
        ? 'Your sheriff commission suspension was reviewed and lifted — your commission is active again.'
        : `Your sheriff commission suspension was reviewed and upheld${input.note ? `: ${input.note}` : '.'}`,
      key: `gov:suspension-review:${updated.status}`, targetType: 'COMMISSION', targetId: commissionId,
    });
    return { commission: updated, outcome: input.outcome };
  }

  // ------------------------------------------------------- internals

  private async mustComplaint(id: string) {
    const c = await this.prisma.sheriffComplaint.findUnique({
      where: { id },
      include: { commission: { select: { userId: true, commissionRef: true } } },
    });
    if (!c) throw new NotFoundException('Complaint not found');
    return c;
  }

  /**
   * The independence invariant — the complainant never investigates or
   * decides their own filing; the accused never investigates or decides
   * a complaint against their commission. Enforced at every reviewer
   * touchpoint, not just at claim time.
   */
  private async assertIndependentReviewer(actor: OversightActor, complaint: {
    complainantId: string; commission: { userId: string };
  }) {
    this.requireOversight(actor);
    if (actor.id === complaint.complainantId) {
      throw new ForbiddenException('The complainant cannot review their own complaint');
    }
    if (actor.id === complaint.commission.userId) {
      throw new ForbiddenException('The accused sheriff cannot review their own complaint');
    }
  }

  private requireOversight(actor: OversightActor) {
    if (actor.role !== 'SUPER_ADMIN' && !SHERIFF_OVERSIGHT.includes(actor.role)) {
      throw new ForbiddenException('Requires sheriff-oversight authority');
    }
  }

  /** Petition eligibility = the election voter floor on the petition's node. */
  private async assertPetitionEligible(userId: string, node: JurisdictionNode) {
    const minAge = await this.configInt('governance.minAccountAgeDays', 30);
    await this.governance.assertVoterFloor(userId, node, minAge);
  }

  private publicComplaint(c: {
    id: string; complaintRef: string; commissionId: string;
    level: JurisdictionLevel; category: SheriffComplaintCategory;
    status: ComplaintStatus; createdAt: Date; decidedAt: Date | null;
    decision: string | null;
  }) {
    return {
      id: c.id, complaintRef: c.complaintRef, commissionId: c.commissionId,
      level: c.level, category: c.category, status: c.status,
      decision: c.decision, decidedAt: c.decidedAt, createdAt: c.createdAt,
    };
  }

  private async configInt(key: string, fallback: number): Promise<number> {
    const row = await this.prisma.platformConfig.findUnique({ where: { key }, select: { value: true } });
    const v = row?.value;
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  }

  private async emit(eventType: string, aggregateId: string, payload: Record<string, unknown>) {
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'GOVERNANCE', aggregateId, eventType,
        payload: payload as Prisma.InputJsonValue,
      },
    }).catch(() => undefined);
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

interface JurisdictionNode {
  level: JurisdictionLevel;
  countryId: string;
  adminAreaId?: string | null;
  localityId?: string | null;
}
