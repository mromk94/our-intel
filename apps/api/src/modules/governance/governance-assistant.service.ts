import {
  ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import type {
  CommunityElection, ModerationCase, Prisma, SheriffCommission, User,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ELECTORAL } from '../../common/auth/staff-roles';
import { GovernanceService } from './governance.service';
import { JurisdictionService } from './jurisdiction.service';
import type { CharterArticle } from './charter.service';

const DAY_MS = 86400e3;

/** Case-reason → charter keyword probes for the provisions matcher. */
const REASON_KEYWORDS: Record<string, RegExp[]> = {
  HARASSMENT: [/harass/i, /abuse/i, /dignity/i, /threat/i, /intimidat/i],
  VIOLENCE: [/violence|harm|threat/i, /incit/i, /safety/i],
  FALSE_INFORMATION: [/misinform|false|decept/i, /accuracy|truth|verif/i],
  SPAM: [/spam/i, /commercial/i, /solicit/i],
  PRIVACY: [/privacy/i, /personal data|doxx|identif/i, /consent/i],
  COPYRIGHT: [/copyright|intellectual|rights/i, /attribution/i],
  DANGEROUS_CONTENT: [/dangerous|self.?harm|weapon|drug/i, /safety/i],
  OTHER: [/conduct|content|moderation/i, /community standards?/i],
};

/** Reason severity for the escalation heuristic (mirrors moderation weights). */
const REASON_SEVERITY: Record<string, number> = {
  VIOLENCE: 40, DANGEROUS_CONTENT: 40, PRIVACY: 30, HARASSMENT: 20,
  FALSE_INFORMATION: 15, COPYRIGHT: 10, SPAM: 5, OTHER: 5,
};

/**
 * Governance AI assistant (PROMPT 19).
 *
 * Two tool families — sheriff-side case work and electoral-side election
 * work — behind one invariant: the assistant ADVISES, it never decides.
 *
 *   * Every payload is marked advisory and carries attribution to the
 *     requesting user (and, for sheriff tools, the exact commission).
 *   * Every call writes an `ai.*` audit row — the trail records that an
 *     AI assistant prepared the material and who asked for it.
 *   * Sheriff tools resolve the exact user + an ACTIVE commission
 *     covering the case's jurisdiction before touching anything — a
 *     CONNECT relationship confers nothing.
 *   * Nothing here writes case/election state. No certify, no
 *     disqualify, no decide — those stay behind their existing
 *     human-decision endpoints.
 */
@Injectable()
export class GovernanceAssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jurisdiction: JurisdictionService,
    private readonly governance: GovernanceService,
  ) {}

  // ---------------------------------------------------------------
  // Sheriff assistant
  // ---------------------------------------------------------------

  /**
   * Case brief — categorize, evidence summary, duplicates, charter
   * provisions, conflicts of interest, case history, escalation
   * recommendation. Advisory only.
   */
  async caseBrief(userId: string, caseId: string) {
    const { kase, commission } = await this.requireCoveringCommission(userId, caseId);

    const [reports, otherCases, charter, appealOnActions, priorComplaints] = await Promise.all([
      this.prisma.contentReport.findMany({
        where: { targetType: kase.targetType, targetId: kase.targetId },
        orderBy: { createdAt: 'asc' },
        select: { reason: true, detail: true, createdAt: true, reporterId: true },
        take: 50,
      }),
      this.prisma.moderationCase.findMany({
        where: { targetType: kase.targetType, targetId: kase.targetId, id: { not: caseId } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true, reason: true, createdAt: true, resolvedAt: true, priority: true },
        take: 20,
      }),
      this.publishedCharter(),
      this.prisma.appeal.findMany({
        where: {
          actionId: { in: kase.actions.map((a) => a.id) },
          status: { in: ['OPEN', 'RETURNED_FOR_REVIEW'] },
        },
        select: { appealRef: true, status: true },
      }),
      this.prisma.sheriffComplaint.count({
        where: {
          commissionId: commission.id,
          status: { in: ['FILED', 'UNDER_REVIEW', 'AWAITING_RESPONSE'] },
        },
      }),
    ]);

    // --- categorization -------------------------------------------------
    const reasonVotes = new Map<string, number>();
    for (const r of reports) reasonVotes.set(r.reason, (reasonVotes.get(r.reason) ?? 0) + 1);
    reasonVotes.set(kase.reason, (reasonVotes.get(kase.reason) ?? 0) + 1);
    const category = [...reasonVotes.entries()].sort((a, b) => b[1] - a[1])[0][0];

    // --- evidence summary (report facts only — no identities) -----------
    const evidence = {
      reportCount: reports.length,
      reasonsCited: [...reasonVotes.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([reason, count]) => ({ reason, count })),
      detailExcerpts: reports
        .filter((r) => r.detail?.trim())
        .slice(0, 5)
        .map((r) => r.detail!.slice(0, 200)),
      windowDays: reports.length
        ? Math.ceil((Date.now() - reports[0].createdAt.getTime()) / DAY_MS)
        : 0,
    };

    // --- duplicates ------------------------------------------------------
    const openDuplicates = otherCases.filter((c) => ['OPEN', 'TRIAGED'].includes(c.status));
    const repeatTarget = otherCases.some((c) => c.resolvedAt);

    // --- charter provisions ---------------------------------------------
    const provisions = this.matchProvisions(charter, [kase.reason, ...reports.map((r) => r.reason)]);

    // --- conflicts of interest -------------------------------------------
    const conflicts: { flag: string; detail: string }[] = [];
    if (kase.reporterId && reports.some((r) => r.reporterId === kase.reporterId && reports.length > 3)) {
      conflicts.push({
        flag: 'repeat_reporter',
        detail: 'The filing reporter accounts for multiple reports on this target — weigh for a personal dispute before heavy enforcement.',
      });
    }
    const ownPriorActions = kase.actions.filter((a) => a.sheriffAction?.commissionId === commission.id);
    if (ownPriorActions.some((a) => a.sheriffAction?.reversedAt)) {
      conflicts.push({
        flag: 'prior_reversed_action',
        detail: 'A prior action by your commission on this case was reversed — independent review is recommended.',
      });
    }
    if (appealOnActions.length) {
      conflicts.push({
        flag: 'pending_appeal',
        detail: `${appealOnActions.length} appeal(s) on this case are under review — enforcement against the appellant is paused by the anti-retaliation rule.`,
      });
    }
    if (priorComplaints > 0) {
      conflicts.push({
        flag: 'commission_under_investigation',
        detail: 'Your commission has an open accountability complaint — consider requesting independent review of significant actions.',
      });
    }

    // --- escalation recommendation ---------------------------------------
    const severity = REASON_SEVERITY[kase.reason] ?? 5;
    const ageHours = (Date.now() - kase.createdAt.getTime()) / 3600e3;
    const openAppeals = appealOnActions.length;
    const escalation = this.recommendEscalation({
      severity, priority: kase.priority, ageHours,
      openDuplicates: openDuplicates.length, repeatTarget, openAppeals,
      reason: kase.reason,
    });

    const brief = {
      advisory: true as const,
      preparedBy: 'GOVERNANCE_AI_ASSISTANT' as const,
      requiresHumanDecision: true as const,
      caseId,
      category,
      status: kase.status,
      priority: kase.priority,
      source: kase.source,
      openedAt: kase.createdAt,
      evidence,
      duplicates: {
        open: openDuplicates.map((c) => ({ id: c.id, reason: c.reason, openedAt: c.createdAt })),
        priorResolved: otherCases.filter((c) => c.resolvedAt).length,
      },
      caseHistory: {
        actionsTaken: kase.actions.length,
        byKind: this.countBy(kase.actions.map((a) => a.kind)),
        priorCasesOnTarget: otherCases.length,
      },
      charterProvisions: provisions,
      conflictsOfInterest: conflicts,
      escalation,
    };
    await this.attribute(userId, 'ai.case_brief_prepared', caseId, {
      commissionId: commission.id, category, escalation: escalation.recommendation,
    });
    return brief;
  }

  /**
   * Draft a moderation notice for an action the sheriff is considering.
   * Returns text only — publishing it is the human's act.
   */
  async draftNotice(
    userId: string, caseId: string,
    input: { kind: string; reason?: string },
  ) {
    const { kase, commission } = await this.requireCoveringCommission(userId, caseId);
    const label = input.kind.toLowerCase().replace(/_/g, ' ');
    const draft = [
      `Moderation notice — community enforcement (${label})`,
      ``,
      `A moderation case concerning a ${kase.targetType.toLowerCase()} in your community was reviewed by your community sheriff.`,
      `Action taken: ${label}.`,
      input.reason?.trim() ? `Reason: ${input.reason.trim()}` : `Reason: ${kase.reason.toLowerCase().replace(/_/g, ' ')}.`,
      ``,
      `This action was taken under the community governance framework and your local civic charter. If you believe this decision was made in error, you may appeal it — an independent reviewer, not the acting sheriff, decides appeals.`,
    ].join('\n');
    await this.attribute(userId, 'ai.notice_drafted', caseId, {
      commissionId: commission.id, kind: input.kind,
    });
    return {
      advisory: true as const,
      preparedBy: 'GOVERNANCE_AI_ASSISTANT' as const,
      requiresHumanDecision: true as const,
      caseId, kind: input.kind, draft,
    };
  }

  /**
   * Community health summary for the caller's jurisdiction — aggregate
   * governance signals only. No complainant identities, no evidence.
   */
  async communityHealth(userId: string, days = 30) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) throw new ForbiddenException('No active commission');
    const commission = mine[0];
    const since = new Date(Date.now() - days * DAY_MS);
    const geo = {
      level: commission.level, countryId: commission.countryId,
      adminAreaId: commission.adminAreaId, localityId: commission.localityId,
    };

    // Cases routed into this jurisdiction — same containment rule the
    // queue uses, applied at the sheriff-action join rather than case geo
    // (cases don't store geo; sheriff actions do).
    const [actions, complaints, petitions] = await Promise.all([
      this.prisma.sheriffAction.findMany({
        where: { commissionId: commission.id, createdAt: { gte: since } },
        select: {
          caseId: true, createdAt: true, reversedAt: true,
          action: { select: { kind: true, createdAt: true, appeals: { select: { status: true } } } },
        },
      }),
      this.prisma.sheriffComplaint.findMany({
        where: { commissionId: commission.id, createdAt: { gte: since } },
        select: { category: true, status: true, decision: true },
      }),
      this.prisma.recallPetition.count({
        where: { countryId: commission.countryId, createdAt: { gte: since } },
      }),
    ]);

    const caseRows = actions.length
      ? await this.prisma.moderationCase.findMany({
          where: { id: { in: [...new Set(actions.map((a) => a.caseId))] } },
          select: { id: true, status: true, createdAt: true, resolvedAt: true },
        })
      : [];
    const caseById = new Map(caseRows.map((c) => [c.id, c]));
    const touched = actions
      .map((a) => caseById.get(a.caseId))
      .filter((c): c is NonNullable<typeof c> => !!c);
    const resolved = touched.filter((c) => c.resolvedAt);
    const avgResolutionHours = resolved.length
      ? resolved.reduce((n, c) => n + c.resolvedAt!.getTime() - c.createdAt.getTime(), 0)
        / resolved.length / 3600e3
      : null;
    const appeals = actions.flatMap((a) => a.action.appeals);
    const openCases = touched.filter((c) => ['OPEN', 'TRIAGED'].includes(c.status)).length;

    const health = {
      advisory: true as const,
      preparedBy: 'GOVERNANCE_AI_ASSISTANT' as const,
      requiresHumanDecision: false as const,
      jurisdiction: geo,
      windowDays: days,
      workload: {
        actionsTaken: actions.length,
        openCasesTouched: openCases,
        resolvedCases: resolved.length,
        avgResolutionHours: avgResolutionHours === null ? null : Math.round(avgResolutionHours * 10) / 10,
      },
      accountability: {
        actionsReversed: actions.filter((a) => a.reversedAt).length,
        appealsFiled: appeals.length,
        appealsUpheld: appeals.filter((a) => a.status === 'OVERTURNED').length,
        complaintsFiled: complaints.length,
        complaintsByCategory: this.countBy(complaints.map((c) => c.category)),
        complaintsSubstantiated: complaints.filter((c) => c.status === 'SUBSTANTIATED').length,
        recallPetitions: petitions,
      },
      outlook: this.healthOutlook({
        openCases, reversed: actions.filter((a) => a.reversedAt).length,
        substantiated: complaints.filter((c) => c.status === 'SUBSTANTIATED').length,
        actions: actions.length,
      }),
    };
    await this.attribute(userId, 'ai.health_summary_prepared', commission.id, {
      commissionId: commission.id, windowDays: days,
    });
    return health;
  }

  // ---------------------------------------------------------------
  // Electoral assistant
  // ---------------------------------------------------------------

  /**
   * Election brief — activity summary, missing-configuration detection,
   * suspicious-voting signals, challenge summary, certification
   * checklist. Advisory only; certification stays a human act.
   */
  async electionBrief(actor: User, electionId: string) {
    this.requireElectoral(actor);
    const election = await this.prisma.communityElection.findUnique({
      where: { id: electionId },
      include: {
        candidacies: { select: { status: true, createdAt: true, statement: true, userId: true } },
        challenges: { select: { kind: true, status: true, createdAt: true, decidedAt: true } },
        recallPetition: { select: { petitionRef: true, status: true } },
      },
    });
    if (!election) throw new NotFoundException('Election not found');

    const ballots = await this.prisma.electionBallot.findMany({
      where: { electionId },
      select: { createdAt: true, candidacyId: true, recallChoice: true },
    });
    const followerCount = await this.prisma.geoFollow.count({
      where: {
        OR: [
          { countryId: election.countryId },
          ...(election.adminAreaId ? [{ adminAreaId: election.adminAreaId }] : []),
          ...(election.localityId ? [{ localityId: election.localityId }] : []),
        ],
      },
    });

    const brief = {
      advisory: true as const,
      preparedBy: 'GOVERNANCE_AI_ASSISTANT' as const,
      requiresHumanDecision: true as const,
      electionId,
      status: election.status,
      activity: this.activitySummary(election, ballots),
      missingConfiguration: this.missingConfiguration(election),
      votingSignals: this.votingSignals(election, ballots, followerCount),
      challenges: {
        total: election.challenges.length,
        open: election.challenges.filter((c) => c.status === 'OPEN').length,
        byKind: this.countBy(election.challenges.map((c) => c.kind)),
        summary: election.challenges.length
          ? `${election.challenges.filter((c) => c.status === 'OPEN').length} open challenge(s) — all must be decided before certification.`
          : 'No challenges filed.',
      },
      certificationChecklist: this.certificationChecklist(election, ballots.length),
    };
    await this.attribute(actor.id, 'ai.election_brief_prepared', electionId, {
      status: election.status,
      blockers: brief.certificationChecklist.filter((c) => c.status === 'BLOCKER').length,
    });
    return brief;
  }

  /**
   * Candidacy summaries — a review aid for the eligibility gate. Flags
   * candidates for human review; it never marks anyone eligible or
   * disqualified.
   */
  async candidacySummaries(actor: User, electionId: string) {
    this.requireElectoral(actor);
    const election = await this.prisma.communityElection.findUnique({
      where: { id: electionId },
      select: {
        id: true, level: true, status: true, countryId: true,
        adminAreaId: true, localityId: true, candidateRules: true,
      },
    });
    if (!election) throw new NotFoundException('Election not found');
    const candidacies = await this.prisma.electionCandidacy.findMany({
      where: { electionId },
      orderBy: { createdAt: 'asc' },
      include: {
        user: {
          select: {
            handle: true, status: true, createdAt: true, role: true,
            profile: { select: { displayName: true } },
            commissions: {
              where: { status: 'ACTIVE' },
              select: { level: true, countryId: true },
            },
          },
        },
      },
    });

    const rows = candidacies.map((c) => {
      const flags: string[] = [];
      if (!c.statement?.trim()) flags.push('no_statement');
      if (c.user.status !== 'ACTIVE') flags.push(`account_${c.user.status.toLowerCase()}`);
      if (c.user.commissions.length) flags.push('holds_active_commission');
      if (c.user.role !== 'USER') flags.push(`staff_role_${c.user.role.toLowerCase()}`);
      const accountAgeDays = (Date.now() - c.user.createdAt.getTime()) / DAY_MS;
      return {
        candidacyId: c.id,
        handle: c.user.handle,
        displayName: c.user.profile?.displayName ?? null,
        status: c.status,
        nominatedAt: c.createdAt,
        statementExcerpt: c.statement?.slice(0, 200) ?? null,
        accountAgeDays: Math.floor(accountAgeDays),
        flags,
        // Review aid only — the human eligibility decision is separate.
        suggestedReview: flags.length ? 'needs_review' : 'no_flags',
      };
    });
    await this.attribute(actor.id, 'ai.candidacies_summarized', electionId, {
      count: rows.length, flagged: rows.filter((r) => r.flags.length).length,
    });
    return {
      advisory: true as const,
      preparedBy: 'GOVERNANCE_AI_ASSISTANT' as const,
      requiresHumanDecision: true as const,
      electionId, candidacies: rows,
    };
  }

  /**
   * Draft an election announcement for the given phase. Text only —
   * posting it is the admin's act (announcements ride the existing
   * audited channel).
   */
  async draftAnnouncement(
    actor: User, electionId: string,
    input: { phase: 'nominations' | 'voting' | 'results' },
  ) {
    this.requireElectoral(actor);
    const election = await this.prisma.communityElection.findUnique({
      where: { id: electionId },
      include: {
        country: { select: { name: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
      },
    });
    if (!election) throw new NotFoundException('Election not found');
    const place = election.locality?.name ?? election.adminArea?.name ?? election.country.name;
    const drafts: Record<string, string> = {
      nominations: [
        `Community sheriff nominations are open for ${place}.`,
        `Qualified residents may stand for the community sheriff seat until ${election.nominationsCloseAt.toDateString()}.`,
        `Submit your candidacy statement through the elections page.`,
      ].join(' '),
      voting: [
        `Voting is now open for the ${place} community sheriff election.`,
        `Cast your ballot before ${election.votingCloseAt.toDateString()}. Voting is confidential and every voter receives a verification receipt.`,
      ].join(' '),
      results: [
        `Results are certified for the ${place} community sheriff election${election.resultRef ? ` (${election.resultRef})` : ''}.`,
        `See the elections page for the official result and the new commission.`,
      ].join(' '),
    };
    const draft = drafts[input.phase];
    await this.attribute(actor.id, 'ai.announcement_drafted', electionId, { phase: input.phase });
    return {
      advisory: true as const,
      preparedBy: 'GOVERNANCE_AI_ASSISTANT' as const,
      requiresHumanDecision: true as const,
      electionId, phase: input.phase, draft,
    };
  }

  // ---------------------------------------------------------------
  // Internals — authority gates + heuristics
  // ---------------------------------------------------------------

  /**
   * Sheriff access gate — the prompt's hard rule. The exact user must
   * hold an ACTIVE commission whose jurisdiction covers the case's
   * resolved node. CONNECT adjacency to a sheriff means nothing here.
   */
  private async requireCoveringCommission(userId: string, caseId: string) {
    const mine = await this.governance.activeCommissions(userId);
    if (!mine.length) {
      throw new ForbiddenException('Sheriff assistance requires an active commission');
    }
    const kase = await this.prisma.moderationCase.findUnique({
      where: { id: caseId },
      include: {
        actions: {
          orderBy: { createdAt: 'asc' },
          include: { sheriffAction: { select: { commissionId: true, reversedAt: true } } },
        },
      },
    });
    if (!kase) throw new NotFoundException('Case not found');
    const route = await this.jurisdiction.routeCase(caseId);
    if (route.unrouted || !route.snapshot.node) {
      throw new ForbiddenException('Case has no resolvable jurisdiction');
    }
    const mineIds = new Set(mine.map((c) => c.id));
    const covering = [route.primary, ...route.escalations]
      .filter((c): c is SheriffCommission => c !== null)
      .find((c) => mineIds.has(c.id));
    if (!covering) {
      throw new ForbiddenException('No active commission covers this case’s jurisdiction');
    }
    return { kase, commission: covering, route };
  }

  private requireElectoral(actor: User) {
    if (!ELECTORAL.includes(actor.role)) {
      throw new ForbiddenException('Electoral assistance requires an electoral role');
    }
  }

  /** Every assistant call leaves an `ai.*` audit row — attribution. */
  private async attribute(
    actorId: string, action: string, targetId: string, metadata: Record<string, unknown>,
  ) {
    await this.prisma.auditLog.create({
      data: {
        actorId, action, targetType: 'ELECTION', targetId,
        metadata: { ...metadata, assistant: 'GOVERNANCE_AI_ASSISTANT', advisory: true } as Prisma.InputJsonValue,
      },
    }).catch(() => undefined);
  }

  private async publishedCharter(): Promise<CharterArticle[]> {
    const v = await this.prisma.charterVersion.findFirst({
      where: { status: 'PUBLISHED' },
      select: { articles: true },
      orderBy: { version: 'desc' },
    });
    return (v?.articles as unknown as CharterArticle[]) ?? [];
  }

  /** Match report reasons → charter article refs by keyword probe. */
  private matchProvisions(articles: CharterArticle[], reasons: string[]) {
    const probes = [...new Set(reasons)].flatMap((r) => REASON_KEYWORDS[r] ?? []);
    if (!probes.length) return [];
    const hits: { articleRef: string; title: string; excerpt: string }[] = [];
    for (const a of articles) {
      for (const s of a.sections ?? []) {
        if (probes.some((re) => re.test(s.text) || re.test(a.title))) {
          hits.push({ articleRef: `${a.ref} §${s.ref}`, title: a.title, excerpt: s.text.slice(0, 200) });
          break; // one excerpt per article is enough for a brief
        }
      }
    }
    return hits.slice(0, 5);
  }

  private recommendEscalation(input: {
    severity: number; priority: number; ageHours: number;
    openDuplicates: number; repeatTarget: boolean; openAppeals: number;
    reason: string;
  }) {
    const drivers: string[] = [];
    if (input.severity >= 30) drivers.push(`severity: ${input.reason.toLowerCase().replace(/_/g, ' ')} cases warrant staff-tier review`);
    if (input.priority >= 50) drivers.push(`case priority ${input.priority} is above the sheriff ceiling`);
    if (input.openAppeals) drivers.push(`${input.openAppeals} open appeal(s) — independence requires an outside reviewer`);
    if (input.repeatTarget) drivers.push('a prior case against this target was already resolved — pattern enforcement exceeds a single case');
    if (input.openDuplicates) drivers.push(`${input.openDuplicates} parallel open case(s) on the same target — consolidate before acting`);
    if (input.ageHours > 72) drivers.push('case has been open over 72 hours without resolution');
    return {
      recommendation: drivers.length >= 2 || input.severity >= 40 ? 'ESCALATE' : drivers.length ? 'REVIEW_FIRST' : 'IN_SCOPE',
      drivers,
      note: 'Escalation routes to trust-safety / electoral administration — a human still decides.',
    };
  }

  private healthOutlook(input: { openCases: number; reversed: number; substantiated: number; actions: number }) {
    const signals: string[] = [];
    if (input.openCases > 5) signals.push('case backlog is building — consider narrowing to highest-priority cases');
    if (input.actions >= 3 && input.reversed / input.actions > 0.25) {
      signals.push('a high share of actions were reversed — review recent decisions against charter standards');
    }
    if (input.substantiated) signals.push('an accountability complaint was substantiated this window — oversight attention is elevated');
    return signals.length ? { status: 'attention_advised', signals } : { status: 'steady', signals: ['no elevated signals in this window'] };
  }

  private activitySummary(
    election: CommunityElection & { candidacies: { status: string; createdAt: Date }[] },
    ballots: { createdAt: Date }[],
  ) {
    const now = Date.now();
    return {
      candidacies: this.countBy(election.candidacies.map((c) => c.status)),
      ballotsCast: ballots.length,
      seats: election.seats,
      window: {
        nominationsOpen: election.nominationsOpenAt.getTime() <= now && election.nominationsCloseAt.getTime() > now,
        votingOpen: election.votingOpenAt.getTime() <= now && election.votingCloseAt.getTime() > now,
        votingClosed: election.votingCloseAt.getTime() <= now,
      },
    };
  }

  /** Missing-config detection — every item is a human-fixable flag. */
  private missingConfiguration(
    election: CommunityElection & { candidacies: { status: string }[]; recallPetition: { petitionRef: string } | null },
  ) {
    const missing: { item: string; detail: string }[] = [];
    if (election.seats < 1) missing.push({ item: 'seats', detail: 'Election has zero seats configured.' });
    if (election.nominationsCloseAt <= election.nominationsOpenAt) {
      missing.push({ item: 'nominations_window', detail: 'Nomination window is empty or inverted.' });
    }
    if (election.votingCloseAt <= election.votingOpenAt) {
      missing.push({ item: 'voting_window', detail: 'Voting window is empty or inverted.' });
    }
    if (election.nominationsCloseAt > election.votingOpenAt) {
      missing.push({ item: 'window_overlap', detail: 'Nominations close after voting opens.' });
    }
    const accepted = election.candidacies.filter((c) => c.status === 'ACCEPTED').length;
    if (election.status !== 'SCHEDULED' && election.status !== 'NOMINATIONS' && !accepted && election.kind !== 'RECALL') {
      missing.push({ item: 'candidacies', detail: 'No accepted candidacies — the election cannot produce a winner.' });
    }
    if (election.kind === 'RECALL' && !election.recallPetition) {
      missing.push({ item: 'recall_petition', detail: 'Recall election is not linked to a petition.' });
    }
    return missing;
  }

  /**
   * Suspicious-pattern detection — aggregate signals only. Ballots are
   * confidential (no voter identity is ever read), so detection is
   * temporal/distributional: bursts, turnout anomalies, dominance.
   * Every signal lands as a human-review flag, never a verdict.
   */
  private votingSignals(
    election: CommunityElection,
    ballots: { createdAt: Date; candidacyId: string | null; recallChoice: string | null }[],
    electorateProxy: number,
  ) {
    const signals: { signal: string; severity: 'LOW' | 'MEDIUM' | 'HIGH'; detail: string }[] = [];
    if (!ballots.length) return signals;
    const open = election.votingOpenAt.getTime();
    const close = election.votingCloseAt.getTime();
    const span = Math.max(close - open, 1);

    // Burst concentration — share of ballots in the busiest 5% window.
    const bucket = Math.max(span / 20, 60e3);
    const buckets = new Map<number, number>();
    for (const b of ballots) {
      const k = Math.floor((b.createdAt.getTime() - open) / bucket);
      buckets.set(k, (buckets.get(k) ?? 0) + 1);
    }
    const maxBucket = Math.max(...buckets.values());
    const burstShare = maxBucket / ballots.length;
    if (burstShare > 0.6 && ballots.length >= 10) {
      signals.push({
        signal: 'ballot_burst', severity: 'MEDIUM',
        detail: `${Math.round(burstShare * 100)}% of ballots arrived in one ~${Math.round(bucket / 60e3)}-minute window — possible coordinated push.`,
      });
    }
    const firstHour = ballots.filter((b) => b.createdAt.getTime() - open < 3600e3).length;
    if (ballots.length >= 10 && firstHour / ballots.length > 0.7) {
      signals.push({
        signal: 'first_hour_rush', severity: 'LOW',
        detail: `${Math.round(firstHour / ballots.length * 100)}% of ballots were cast in the first hour after voting opened.`,
      });
    }
    // Turnout vs the node's follower proxy — >100% means votes outnumber
    // the engaged electorate (proxy is approximate; flag, not verdict).
    if (electorateProxy > 0 && ballots.length > electorateProxy * 1.25) {
      signals.push({
        signal: 'turnout_anomaly', severity: 'HIGH',
        detail: `${ballots.length} ballots vs ~${electorateProxy} geo-followers in the jurisdiction — review eligibility rules before certifying.`,
      });
    }
    // Dominance — a landslide isn't suspicious alone, so LOW + note.
    const perChoice = new Map<string, number>();
    for (const b of ballots) {
      const k = b.candidacyId ?? b.recallChoice ?? 'unknown';
      perChoice.set(k, (perChoice.get(k) ?? 0) + 1);
    }
    const top = Math.max(...perChoice.values());
    if (ballots.length >= 10 && top / ballots.length > 0.9) {
      signals.push({
        signal: 'single_choice_dominance', severity: 'LOW',
        detail: `One choice holds ${Math.round(top / ballots.length * 100)}% of ballots — verify organic turnout.`,
      });
    }
    return signals;
  }

  /**
   * Certification checklist — the human certifier's preflight. PASS/WARN/
   * BLOCKER per item; the certifier still decides.
   */
  private certificationChecklist(election: CommunityElection & { challenges: { status: string }[] }, ballotCount: number) {
    const items: { item: string; status: 'PASS' | 'WARN' | 'BLOCKER'; detail: string }[] = [];
    const votingClosed = election.votingCloseAt.getTime() <= Date.now();
    items.push({
      item: 'voting_window_closed', status: votingClosed ? 'PASS' : 'BLOCKER',
      detail: votingClosed ? 'Voting window has closed.' : 'Voting window is still open.',
    });
    items.push({
      item: 'tally_frozen', status: election.tallySnapshot ? 'PASS' : 'BLOCKER',
      detail: election.tallySnapshot ? 'Tally snapshot frozen at close.' : 'No tally snapshot — run the close transition first.',
    });
    const openChallenges = election.challenges.filter((c) => c.status === 'OPEN').length;
    items.push({
      item: 'challenges_decided', status: openChallenges ? 'BLOCKER' : 'PASS',
      detail: openChallenges ? `${openChallenges} challenge(s) still open.` : 'All challenges decided.',
    });
    items.push({
      item: 'ballots_present', status: ballotCount ? 'PASS' : 'WARN',
      detail: ballotCount ? `${ballotCount} ballot(s) on record.` : 'Zero ballots — certifying would mint an uncontested seat.',
    });
    items.push({
      item: 'result_ref_pending', status: election.resultRef ? 'PASS' : 'PASS',
      detail: election.resultRef ? `Result ref ${election.resultRef} already minted.` : 'Result ref mints at certification.',
    });
    return items;
  }

  private countBy(values: (string | null | undefined)[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const v of values) {
      if (!v) continue;
      out[v] = (out[v] ?? 0) + 1;
    }
    return out;
  }
}
