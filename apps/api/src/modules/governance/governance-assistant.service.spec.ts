import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { GovernanceAssistantService } from './governance-assistant.service';
import type { GovernanceService } from './governance.service';
import type { JurisdictionService } from './jurisdiction.service';

/**
 * PROMPT 19 — the assistant's contract: advisory payloads only, exact
 * user + active commission required for sheriff tools, electoral role
 * for electoral tools, an `ai.*` audit row on every call, and zero
 * state writes beyond that audit record.
 */

const makePrisma = () => ({
  moderationCase: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  contentReport: { findMany: jest.fn().mockResolvedValue([]) },
  appeal: { findMany: jest.fn().mockResolvedValue([]) },
  sheriffComplaint: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
  sheriffAction: { findMany: jest.fn().mockResolvedValue([]) },
  recallPetition: { count: jest.fn().mockResolvedValue(0) },
  charterVersion: { findFirst: jest.fn().mockResolvedValue(null) },
  communityElection: { findUnique: jest.fn(), update: jest.fn() },
  electionBallot: { findMany: jest.fn().mockResolvedValue([]) },
  electionCandidacy: { findMany: jest.fn().mockResolvedValue([]) },
  geoFollow: { count: jest.fn().mockResolvedValue(0) },
  auditLog: { create: jest.fn().mockResolvedValue({}) },
});

const commission = (over: Record<string, unknown> = {}) => ({
  id: 'comm-1', userId: 'u-sheriff', level: 'LOCALITY',
  countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
  status: 'ACTIVE', ...over,
});

const kase = (over: Record<string, unknown> = {}) => ({
  id: 'case-1', targetType: 'REPORT', targetId: 'report-1',
  reason: 'HARASSMENT', source: 'REPORT', status: 'OPEN', priority: 10,
  reporterId: 'reporter-1', createdAt: new Date(), resolvedAt: null,
  actions: [], ...over,
});

const election = (over: Record<string, unknown> = {}) => ({
  id: 'e1', kind: 'REGULAR', level: 'LOCALITY', countryId: 'ng',
  adminAreaId: 'lagos-state', localityId: 'lagos', seats: 1,
  status: 'VOTING',
  nominationsOpenAt: new Date(Date.now() - 10 * 86400e3),
  nominationsCloseAt: new Date(Date.now() - 3 * 86400e3),
  votingOpenAt: new Date(Date.now() - 86400e3),
  votingCloseAt: new Date(Date.now() + 86400e3),
  tallySnapshot: null, resultRef: null, certifiedAt: null,
  candidacies: [{ status: 'ACCEPTED', createdAt: new Date(), statement: 's', userId: 'c1' }],
  challenges: [], recallPetition: null, ...over,
});

const svc = () => {
  const prisma = makePrisma();
  const jurisdiction = {
    routeCase: jest.fn().mockResolvedValue({
      unrouted: false,
      snapshot: { node: { countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos' } },
      primary: commission(), escalations: [],
    }),
  };
  const governance = {
    activeCommissions: jest.fn().mockResolvedValue([commission()]),
  };
  const s = new GovernanceAssistantService(
    prisma as never,
    jurisdiction as unknown as JurisdictionService,
    governance as unknown as GovernanceService,
  );
  return { s, prisma, jurisdiction, governance };
};

const electoral = (role = 'ELECTORAL_ADMIN') =>
  ({ id: 'ea-1', role } as never);

/** Every assistant payload must carry the advisory contract. */
const expectAdvisory = (payload: Record<string, unknown>) => {
  expect(payload.advisory).toBe(true);
  expect(payload.preparedBy).toBe('GOVERNANCE_AI_ASSISTANT');
};

describe('GovernanceAssistantService — sheriff access', () => {
  it('refuses users with no active commission — CONNECT adjacency grants nothing', async () => {
    const { s, governance, jurisdiction } = svc();
    governance.activeCommissions.mockResolvedValue([]);
    await expect(s.caseBrief('u-connected-but-not-sheriff', 'case-1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    // The case was never even loaded — denial precedes data access.
    expect(jurisdiction.routeCase).not.toHaveBeenCalled();
  });

  it('refuses when the caller’s commission does not cover the case jurisdiction', async () => {
    const { s, prisma, jurisdiction } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(kase());
    jurisdiction.routeCase.mockResolvedValue({
      unrouted: false,
      snapshot: { node: { countryId: 'ng', adminAreaId: 'other', localityId: 'other' } },
      primary: commission({ id: 'comm-other', userId: 'someone-else' }),
      escalations: [],
    });
    await expect(s.caseBrief('u-sheriff', 'case-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses unroutable cases (no resolvable jurisdiction)', async () => {
    const { s, prisma, jurisdiction } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(kase());
    jurisdiction.routeCase.mockResolvedValue({
      unrouted: true, snapshot: { node: null }, primary: null, escalations: [],
    });
    await expect(s.caseBrief('u-sheriff', 'case-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('404s a missing case', async () => {
    const { s, prisma } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(null);
    await expect(s.caseBrief('u-sheriff', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('GovernanceAssistantService — case brief', () => {
  it('produces a categorized brief with evidence, duplicates, conflicts and an audit row', async () => {
    const { s, prisma } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(kase({
      actions: [
        { id: 'a1', kind: 'WARNING', sheriffAction: { commissionId: 'comm-1', reversedAt: new Date() } },
      ],
    }));
    prisma.contentReport.findMany.mockResolvedValue([
      { reason: 'HARASSMENT', detail: 'repeated threats in replies', createdAt: new Date(), reporterId: 'reporter-1' },
      { reason: 'HARASSMENT', detail: 'targeted abuse', createdAt: new Date(), reporterId: 'reporter-2' },
      { reason: 'SPAM', detail: null, createdAt: new Date(), reporterId: 'reporter-3' },
    ]);
    prisma.moderationCase.findMany.mockResolvedValue([
      { id: 'case-2', status: 'OPEN', reason: 'HARASSMENT', createdAt: new Date(), resolvedAt: null, priority: 5 },
    ]);
    prisma.appeal.findMany.mockResolvedValue([{ appealRef: 'OI-A-1', status: 'OPEN' }]);
    prisma.charterVersion.findFirst.mockResolvedValue({
      articles: [
        { ref: 'Art. 4', title: 'Dignity and safety', sections: [{ ref: '1', text: 'No member shall face harassment or intimidation.' }] },
      ],
    });

    const brief = await s.caseBrief('u-sheriff', 'case-1');
    expectAdvisory(brief);
    expect(brief.category).toBe('HARASSMENT');
    expect(brief.evidence.reportCount).toBe(3);
    expect(brief.evidence.reasonsCited[0]).toEqual({ reason: 'HARASSMENT', count: 3 }); // 2 reports + the case itself
    expect(brief.duplicates.open).toHaveLength(1);
    expect(brief.charterProvisions[0].articleRef).toMatch(/Art\. 4/);
    // Conflicts: reversed own action + open appeal.
    const flags = brief.conflictsOfInterest.map((c) => c.flag);
    expect(flags).toContain('prior_reversed_action');
    expect(flags).toContain('pending_appeal');
    // A pending appeal drives REVIEW_FIRST at minimum.
    expect(['REVIEW_FIRST', 'ESCALATE']).toContain(brief.escalation.recommendation);

    const audit = prisma.auditLog.create.mock.calls[0][0].data;
    expect(audit.action).toBe('ai.case_brief_prepared');
    expect(audit.actorId).toBe('u-sheriff');
    expect(audit.metadata.commissionId).toBe('comm-1');
    expect(audit.metadata.assistant).toBe('GOVERNANCE_AI_ASSISTANT');
  });

  it('recommends ESCALATE for high-severity reasons', async () => {
    const { s, prisma } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(kase({ reason: 'VIOLENCE', priority: 60 }));
    const brief = await s.caseBrief('u-sheriff', 'case-1');
    expect(brief.escalation.recommendation).toBe('ESCALATE');
  });
});

describe('GovernanceAssistantService — notice drafting', () => {
  it('drafts advisory notice text and audits it — no state writes', async () => {
    const { s, prisma } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(kase());
    const out = await s.draftNotice('u-sheriff', 'case-1', { kind: 'CONTENT_REMOVAL', reason: 'Targeted harassment' });
    expectAdvisory(out);
    expect(out.draft).toMatch(/content removal/i);
    expect(out.draft).toMatch(/appeal/i);
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('ai.notice_drafted');
    // Nothing on the case was touched — reads only + the audit row.
    expect(prisma.moderationCase.findMany).not.toHaveBeenCalled(); // no case writes at all in this path
  });
});

describe('GovernanceAssistantService — community health', () => {
  it('aggregates workload + accountability signals without identities', async () => {
    const { s, prisma } = svc();
    const open = new Date(Date.now() - 40 * 3600e3);
    prisma.sheriffAction.findMany.mockResolvedValue([
      {
        caseId: 'case-1', createdAt: new Date(), reversedAt: null,
        action: { kind: 'WARNING', createdAt: new Date(), appeals: [] },
      },
    ]);
    prisma.moderationCase.findMany.mockResolvedValue([
      { id: 'case-1', status: 'RESOLVED', createdAt: open, resolvedAt: new Date() },
    ]);
    prisma.sheriffComplaint.findMany.mockResolvedValue([
      { category: 'ABUSE_OF_AUTHORITY', status: 'FILED', decision: null },
    ]);
    const out = await s.communityHealth('u-sheriff', 30);
    expectAdvisory(out);
    expect(out.workload.actionsTaken).toBe(1);
    expect(out.workload.resolvedCases).toBe(1);
    expect(out.accountability.complaintsFiled).toBe(1);
    expect(out.accountability.complaintsByCategory.ABUSE_OF_AUTHORITY).toBe(1);
    // Aggregate-only: no complainant handles anywhere in the payload.
    expect(JSON.stringify(out)).not.toMatch(/reporter|complainant|handle/i);
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('ai.health_summary_prepared');
  });

  it('still requires an active commission', async () => {
    const { s, governance } = svc();
    governance.activeCommissions.mockResolvedValue([]);
    await expect(s.communityHealth('u1', 30)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('GovernanceAssistantService — electoral access + briefs', () => {
  it('refuses ordinary users — no inherited authority', async () => {
    const { s } = svc();
    await expect(s.electionBrief(electoral('USER'), 'e1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(s.candidacySummaries(electoral('USER'), 'e1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(s.draftAnnouncement(electoral('USER'), 'e1', { phase: 'voting' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('produces the election brief — activity, missing config, checklist, audit', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findUnique.mockResolvedValue(election({
      challenges: [{ kind: 'TALLY_DISCREPANCY', status: 'OPEN', createdAt: new Date(), decidedAt: null }],
    }));
    prisma.electionBallot.findMany.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => ({
        createdAt: new Date(Date.now() - 20 * 3600e3 + i * 60e3), // burst: all within 20 minutes
        candidacyId: 'cand-1', recallChoice: null,
      })),
    );
    prisma.geoFollow.count.mockResolvedValue(500);

    const brief = await s.electionBrief(electoral(), 'e1');
    expectAdvisory(brief);
    expect(brief.activity.ballotsCast).toBe(20);
    expect(brief.challenges.open).toBe(1);
    // Checklist blockers: voting window open + open challenge + no tally.
    const blockers = brief.certificationChecklist.filter((c) => c.status === 'BLOCKER').map((c) => c.item);
    expect(blockers).toEqual(expect.arrayContaining(['voting_window_closed', 'tally_frozen', 'challenges_decided']));
    // Burst concentration flagged.
    expect(brief.votingSignals.some((v) => v.signal === 'ballot_burst')).toBe(true);
    const audit = prisma.auditLog.create.mock.calls[0][0].data;
    expect(audit.action).toBe('ai.election_brief_prepared');
    expect(audit.actorId).toBe('ea-1');
  });

  it('flags missing configuration — inverted windows + no accepted candidates', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findUnique.mockResolvedValue(election({
      nominationsOpenAt: new Date('2027-01-10'), nominationsCloseAt: new Date('2027-01-05'), // inverted
      votingOpenAt: new Date('2027-01-06'), votingCloseAt: new Date('2027-01-01'),           // inverted
      candidacies: [],
    }));
    const brief = await s.electionBrief(electoral(), 'e1');
    const items = brief.missingConfiguration.map((m) => m.item);
    expect(items).toEqual(expect.arrayContaining(['nominations_window', 'voting_window', 'candidacies']));
  });

  it('summarizes candidacies with review flags — never an eligibility decision', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findUnique.mockResolvedValue(election());
    prisma.electionCandidacy.findMany.mockResolvedValue([
      {
        id: 'c1', statement: null, status: 'NOMINATED', createdAt: new Date(),
        user: {
          handle: 'newcomer', status: 'ACTIVE', createdAt: new Date(Date.now() - 86400e3), role: 'USER',
          profile: null, commissions: [],
        },
      },
    ]);
    const out = await s.candidacySummaries(electoral(), 'e1');
    expectAdvisory(out);
    expect(out.candidacies[0].flags).toContain('no_statement');
    expect(out.candidacies[0].suggestedReview).toBe('needs_review');
    // Advisory — the candidacy row itself is untouched.
    expect(out.candidacies[0].status).toBe('NOMINATED');
  });

  it('drafts phase announcements as advisory text', async () => {
    const { s, prisma } = svc();
    prisma.communityElection.findUnique.mockResolvedValue(election({
      country: { name: 'Nigeria' }, adminArea: { name: 'Lagos State' }, locality: { name: 'Lagos' },
    }));
    const out = await s.draftAnnouncement(electoral(), 'e1', { phase: 'voting' });
    expectAdvisory(out);
    expect(out.draft).toMatch(/Lagos/);
    expect(out.draft).toMatch(/confidential/i);
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('ai.announcement_drafted');
  });
});

describe('GovernanceAssistantService — the no-authority invariant', () => {
  it('assistant calls never write case, election or commission state', async () => {
    const { s, prisma } = svc();
    prisma.moderationCase.findUnique.mockResolvedValue(kase());
    prisma.communityElection.findUnique.mockResolvedValue(election());
    await s.caseBrief('u-sheriff', 'case-1');
    await s.electionBrief(electoral(), 'e1');
    // The only create/write in the service is the audit row.
    const writes = Object.entries(prisma)
      .filter(([model, table]) => model !== 'auditLog')
      .flatMap(([model, table]) =>
        Object.entries(table as Record<string, jest.Mock>)
          .filter(([method]) => ['create', 'update', 'updateMany', 'delete', 'createMany'].includes(method))
          .filter(([, fn]) => fn.mock.calls.length > 0)
          .map(([model2, method]) => `${model}.${model2}.${method}`),
      );
    expect(writes).toEqual([]);
    // And the audit rows are the ai.* family, always advisory-marked.
    for (const call of prisma.auditLog.create.mock.calls) {
      expect(call[0].data.action).toMatch(/^ai\./);
      expect(call[0].data.metadata.advisory).toBe(true);
    }
  });
});
