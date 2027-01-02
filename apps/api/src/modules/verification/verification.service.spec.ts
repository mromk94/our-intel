import { BadRequestException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { RateLimiter } from '../../common/rate-limit';
import { VerificationService } from './verification.service';

/**
 * VerificationService tested in isolation — Prisma + the rate limiter are
 * mocked, so the module proves its own logic without a database.
 */
describe('VerificationService', () => {
  let service: VerificationService;
  let prisma: {
    intelReport: { findFirst: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    intelConfirmation: { upsert: jest.Mock; groupBy: jest.Mock; deleteMany: jest.Mock; findMany: jest.Mock };
    intelEvidence: { groupBy: jest.Mock };
    verificationReview: { findFirst: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
    verificationDecision: { findMany: jest.Mock };
    agentAssessment: { create: jest.Mock; findMany: jest.Mock; count: jest.Mock };
    independentSource: { create: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock; groupBy: jest.Mock };
    $transaction: jest.Mock;
  };
  let limiter: { assertWithin: jest.Mock };

  const report = { id: 'r1', verificationStatus: 'UNVERIFIED', authorId: 'author-1' };

  function txMock(overrides: Record<string, unknown> = {}) {
    return {
      verificationDecision: { create: jest.fn().mockResolvedValue({ id: 'd1' }) },
      verificationReview: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'v1' }) },
      intelReport: { update: jest.fn() },
      outboxEvent: { create: jest.fn() },
          reputationEvent: { create: jest.fn() },
    civicContribution: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'cc-1', createdAt: new Date() })),
      findUnique: jest.fn(),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      update: jest.fn(),
    },
    reputationRule: { findMany: jest.fn(async () => []) },
    reputationFlag: { upsert: jest.fn() },
    intelPointTransaction: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'pt-1' })),
      findFirst: jest.fn(async () => null),
    },
    reputationAccount: {
      upsert: jest.fn(async ({ where }: any) => ({
        userId: where.userId, availablePoints: 0, lifetimeEarned: 0,
        currentStreak: 0, lastContributionAt: null, version: 0,
      })),
      update: jest.fn(async ({ data }: any) => data),
      updateMany: jest.fn(),
      findUnique: jest.fn(async () => null),
    },
      ...overrides,
    };
  }

  beforeEach(async () => {
    prisma = {
      intelReport: {
        findFirst: jest.fn().mockResolvedValue(report),
        findUnique: jest.fn(),
        update: jest.fn().mockImplementation(({ data }: any) => ({ id: 'r1', ...data })),
      },
      intelConfirmation: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        groupBy: jest.fn().mockResolvedValue([{ type: 'FIRSTHAND_EYEWITNESS', _count: 2, _sum: { weight: 6 } }]),
        deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      agentAssessment: {
        create: jest.fn().mockImplementation(({ data }: any) => ({ id: 'as-1', ...data })),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      independentSource: {
        create: jest.fn().mockImplementation(({ data }: any) => ({ id: 'src-1', ...data })),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      intelEvidence: { groupBy: jest.fn().mockResolvedValue([]) },
      verificationReview: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'v1' }),
        update: jest.fn(),
      },
      verificationDecision: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(txMock())),
    };
    limiter = { assertWithin: jest.fn().mockResolvedValue(undefined) };

    const module = await Test.createTestingModule({
      providers: [
        VerificationService,
        { provide: PrismaService, useValue: prisma },
        { provide: RateLimiter, useValue: limiter },
      ],
    }).compile();
    service = module.get(VerificationService);
  });

  it('confirms once per user — re-confirming updates type, never the count', async () => {
    await service.confirm('u1', 'OI-2026-0001', { type: 'FIRSTHAND_EYEWITNESS' });
    await service.confirm('u1', 'OI-2026-0001', { type: 'SECONDHAND_INFORMATION' });

    for (const call of prisma.intelConfirmation.upsert.mock.calls) {
      expect(call[0].where).toEqual({ reportId_userId: { reportId: 'r1', userId: 'u1' } });
    }
    // second call downgrades type + weight on the SAME row
    expect(prisma.intelConfirmation.upsert.mock.calls[1][0].update)
      .toEqual(expect.objectContaining({ type: 'SECONDHAND_INFORMATION', weight: 1 }));
    expect(prisma.intelConfirmation.upsert.mock.calls[0][0].create)
      .toEqual(expect.objectContaining({ type: 'FIRSTHAND_EYEWITNESS', weight: 3 }));
  });

  it('weights conflicting accounts negatively and queues a dispute review', async () => {
    let captured: ReturnType<typeof txMock> | undefined;
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => {
      const tx = txMock();
      captured = tx;
      return fn(tx);
    });

    await service.confirm('u1', 'r1', { type: 'CONFLICTING_ACCOUNT' });

    expect(captured?.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ kind: 'DISPUTED_SIGNAL' }) }),
    );
    expect(prisma.intelConfirmation.upsert.mock.calls[0][0].create.weight).toBe(-1);
  });

  it('rejects self-confirmation', async () => {
    await expect(service.confirm('author-1', 'r1', {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.intelConfirmation.upsert).not.toHaveBeenCalled();
  });

  it('rate-limits confirmation bursts', async () => {
    limiter.assertWithin.mockRejectedValue(new HttpException({ code: 'RATE_LIMITED' }, 429));
    await expect(service.confirm('u1', 'r1', {})).rejects.toMatchObject({ status: 429 });
    expect(prisma.intelConfirmation.upsert).not.toHaveBeenCalled();
  });

  it('404s when confirming a missing report', async () => {
    prisma.intelReport.findFirst.mockResolvedValue(null);
    await expect(service.confirm('u1', 'nope', {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('records a decision and writes an outbox event in one transaction', async () => {
    const tx = txMock();
    prisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));

    await service.decide('mod1', 'r1', 'CORROBORATED', 'two independent witnesses');

    expect(tx.verificationDecision.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fromStatus: 'UNVERIFIED', toStatus: 'CORROBORATED' }),
      }),
    );
    expect(tx.outboxEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ eventType: 'intel.report.verification_changed' }),
      }),
    );
  });

  it('a DISPUTED decision opens an escalation review in the same tx', async () => {
    const tx = txMock();
    prisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));

    await service.decide('mod1', 'r1', 'DISPUTED', 'conflicting credible accounts');

    expect(tx.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'DISPUTED_SIGNAL', priority: 15 }),
      }),
    );
  });

  it('rejects a no-op status transition', async () => {
    prisma.intelReport.findFirst.mockResolvedValue({ ...report, verificationStatus: 'VERIFIED' });
    await expect(service.decide('mod1', 'r1', 'VERIFIED', 'again')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('VERIFIED prices author + validator rewards — but never self-validation', async () => {
    const tx = txMock();
    prisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx));

    // Validator ≠ author: both rewards land.
    await service.decide('mod1', 'r1', 'VERIFIED', 'verified');
    const types = tx.civicContribution.create.mock.calls.map(
      (c: any) => `${c[0].data.contributionType}@${c[0].data.userId}`,
    );
    expect(types).toContain('REPORT_VALIDATED@author-1');
    expect(types).toContain('VALIDATION_CONFIRMED@mod1');
    // The validator reward is priced by the confirmed-accurate rule (8 IP).
    const validator = tx.civicContribution.create.mock.calls.find(
      (c: any) => c[0].data.contributionType === 'VALIDATION_CONFIRMED',
    );
    expect(validator![0].data.basePoints).toBe(8);

    // Self-validation: author validates their own report → no VALIDATION_CONFIRMED.
    tx.civicContribution.create.mockClear();
    await service.decide('author-1', 'r1', 'VERIFIED', 'self');
    const selfTypes = tx.civicContribution.create.mock.calls.map(
      (c: any) => c[0].data.contributionType,
    );
    expect(selfTypes).toContain('REPORT_VALIDATED');
    expect(selfTypes).not.toContain('VALIDATION_CONFIRMED');
  });

  it('explain returns plain-language reasons — never just a bare status', async () => {
    prisma.verificationDecision.findMany.mockResolvedValue([
      { fromStatus: 'UNVERIFIED', toStatus: 'CORROBORATED', rationale: 'two witnesses', createdAt: new Date(), decider: { handle: 'mod1', role: 'MODERATOR' } },
    ]);
    prisma.intelEvidence.groupBy.mockResolvedValue([{ status: 'ACCEPTED', _count: 2 }]);

    const out = await service.explain('r1');

    expect(out.verificationStatus).toBe('UNVERIFIED');
    expect(out.reasons.join(' ')).toContain('two witnesses');
    expect(out.reasons.join(' ')).toContain('2 firsthand eyewitness');
    expect(out.reasons.join(' ')).toContain('2 pieces of evidence accepted');
    expect(out.confirmations.weighted).toBe(6);
  });

  it('explain flags conflicting accounts for the reader', async () => {
    prisma.intelConfirmation.groupBy.mockResolvedValue([
      { type: 'CONFLICTING_ACCOUNT', _count: 1, _sum: { weight: -1 } },
    ]);
    const out = await service.explain('r1');
    expect(out.reasons.join(' ')).toContain('Conflicting accounts exist');
  });

  it('appeal creates a review row and dedupes per user', async () => {
    const created = await service.appeal('u9', 'r1', 'status is wrong — I was there');
    expect(prisma.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'APPEAL', notes: expect.stringContaining('by:u9') }),
      }),
    );
    expect(created.id).toBe('v1');

    prisma.verificationReview.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(service.appeal('u9', 'r1', 'again')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('escalateIfSensitive queues elections/security/emergency only', async () => {
    let captured: ReturnType<typeof txMock> | undefined;
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => {
      const tx = txMock();
      captured = tx;
      return fn(tx);
    });

    prisma.intelReport.findUnique.mockResolvedValue({ id: 'r1', category: { key: 'elections' } });
    await service.escalateIfSensitive('r1');
    expect(captured?.verificationReview.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ kind: 'SENSITIVE_CATEGORY', priority: 10 }) }),
    );

    captured = undefined;
    prisma.intelReport.findUnique.mockResolvedValue({ id: 'r1', category: { key: 'weather' } });
    await service.escalateIfSensitive('r1');
    expect(captured).toBeUndefined(); // never reached the escalation tx
  });

  it('resolveReview records the reviewer and rejects double-resolution', async () => {
    prisma.verificationReview.findUnique
      .mockResolvedValueOnce({ id: 'v1', status: 'PENDING' })
      .mockResolvedValueOnce({ id: 'v1', status: 'APPROVED' });

    await service.resolveReview('mod1', 'v1', { status: 'APPROVED', notes: 'checked' });
    expect(prisma.verificationReview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'APPROVED', reviewerId: 'mod1' }),
      }),
    );

    await expect(service.resolveReview('mod1', 'v1', { status: 'REJECTED' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});

/* ================================================================== */
/* CONNECT-08 — the corroboration stack. Every test here also proves   */
/* the negative: nothing in these paths can touch official status.      */
/* ================================================================== */
describe('VerificationService — corroboration layers', () => {
  let service: VerificationService;
  let prisma: any;
  let limiter: { assertWithin: jest.Mock };

  const report = {
    id: 'r1', verificationStatus: 'UNVERIFIED', authorId: 'author-1',
    corroborationRequestedAt: null as Date | null,
  };

  beforeEach(async () => {
    prisma = {
      intelReport: {
        findFirst: jest.fn().mockResolvedValue(report),
        findUnique: jest.fn(),
        update: jest.fn().mockImplementation(({ data }: any) => ({ id: 'r1', ...data })),
      },
      intelConfirmation: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        groupBy: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      agentAssessment: {
        create: jest.fn().mockImplementation(({ data }: any) => ({
          id: 'as-1', stance: data.stance, summary: data.summary,
          findings: data.findings, createdAt: new Date(), agent: { name: 'A', provider: 'claude' },
        })),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      independentSource: {
        create: jest.fn().mockImplementation(({ data }: any) => ({
          id: 'src-1', ...data, retrievedAt: new Date(), agent: { name: 'A' },
        })),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      intelEvidence: { groupBy: jest.fn().mockResolvedValue([]) },
      verificationReview: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation(({ data }: any) => ({ id: 'v1', ...data })),
        update: jest.fn(),
      },
      verificationDecision: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn({
        verificationReview: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }: any) => ({ id: 'vtx', ...data })),
        },
      })),
    };
    limiter = { assertWithin: jest.fn().mockResolvedValue(undefined) };
    const module = await Test.createTestingModule({
      providers: [
        VerificationService,
        { provide: PrismaService, useValue: prisma },
        { provide: RateLimiter, useValue: limiter },
      ],
    }).compile();
    service = module.get(VerificationService);
  });

  const PROV = { agentId: 'agent-1', connectionId: 'conn-1' };
  const LONG_SUMMARY = 'Report description matches two independent reports in the same area; event time consistent.';

  it('assess — stamps agent provenance + the AI_ASSISTED_ASSESSMENT label, never status', async () => {
    const out = await service.assess('u1', 'r1', {
      summary: LONG_SUMMARY, stance: 'SUPPORTS',
      findings: { missingInfo: ['exact time of ignition'] },
    }, PROV);
    expect(out.label).toBe('AI_ASSISTED_ASSESSMENT');
    expect(out.note).toContain('does not change verification status');
    const data = prisma.agentAssessment.create.mock.calls[0][0].data;
    expect(data.agentId).toBe('agent-1');
    expect(data.userId).toBe('u1');
    // the report row is never written — no status path exists here
    expect(prisma.intelReport.update).not.toHaveBeenCalled();
    expect(prisma.verificationReview.create).not.toHaveBeenCalled();
  });

  it('assess — CONTRADICTS stance queues an AI_FLAG human review', async () => {
    let captured: any;
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => {
      const tx = {
        verificationReview: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }: any) => { captured = data; return { id: 'vtx' }; }),
        },
      };
      return fn(tx);
    });
    const out = await service.assess('u1', 'r1', {
      summary: LONG_SUMMARY, stance: 'CONTRADICTS',
      findings: { contradictions: ['report says transformer, grid operator says line fault'] },
    }, PROV);
    expect(out.reviewId).toBe('vtx');
    expect(captured.kind).toBe('AI_FLAG');
  });

  it('assess — thin assertions are refused (≥40 chars of analysis required)', async () => {
    await expect(service.assess('u1', 'r1', { summary: 'looks true' }, PROV))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.agentAssessment.create).not.toHaveBeenCalled();
  });

  it('assess — rate-limited per user', async () => {
    limiter.assertWithin.mockRejectedValue(new HttpException({ code: 'RATE_LIMITED' }, 429));
    await expect(service.assess('u1', 'r1', { summary: LONG_SUMMARY }, PROV))
      .rejects.toMatchObject({ status: 429 });
    expect(prisma.agentAssessment.create).not.toHaveBeenCalled();
  });

  it('addSource — records publisher, dates, excerpt + agent provenance', async () => {
    const out = await service.addSource('u1', 'r1', {
      url: 'https://news.example/story?id=7&utm_source=rss',
      publisher: 'News Example',
      excerpt: 'Utility confirms transformer failure on Elm Street at 18:40.',
      publishedAt: '2020-02-14T19:00:00Z',
    }, PROV);
    expect(out.duplicate).toBe(false);
    const data = prisma.independentSource.create.mock.calls[0][0].data;
    expect(data.agentId).toBe('agent-1');
    expect(data.submittedById).toBe('u1');
    expect(data.relationship).toBe('SUPPORTS');
    // urlKey normalized — tracking param stripped
    expect(data.urlKey).toBe('https://news.example/story?id=7');
    expect(out.note).toContain('does not verify');
  });

  it('addSource — same normalized URL dedupes instead of inflating the registry', async () => {
    prisma.independentSource.findUnique.mockResolvedValue({ id: 'src-existing' });
    const out = await service.addSource('u1', 'r1', {
      url: 'https://NEWS.example/story/?utm_campaign=x',
      publisher: 'News Example',
      excerpt: 'Utility confirms transformer failure on Elm Street at 18:40.',
    }, PROV);
    expect(out.duplicate).toBe(true);
    expect(out.source.id).toBe('src-existing');
    expect(prisma.independentSource.create).not.toHaveBeenCalled();
  });

  it('addSource — CONTRADICTS queues a DISPUTED_SIGNAL review, never flips status', async () => {
    let captured: any;
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => {
      const tx = {
        verificationReview: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }: any) => { captured = data; return { id: 'vtx' }; }),
        },
      };
      return fn(tx);
    });
    const out = await service.addSource('u1', 'r1', {
      url: 'https://grid.example/incidents/9', publisher: 'Grid Operator',
      excerpt: 'Operator log shows the fault was a downed line, not a transformer.',
      relationship: 'CONTRADICTS',
    }, PROV);
    expect(out.reviewId).toBe('vtx');
    expect(captured.kind).toBe('DISPUTED_SIGNAL');
    expect(prisma.intelReport.update).not.toHaveBeenCalled();
  });

  it('addSource — refuses non-http urls, thin excerpts, future pub dates', async () => {
    await expect(service.addSource('u1', 'r1', {
      url: 'ftp://x', publisher: 'P', excerpt: 'a'.repeat(25),
    }, PROV)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addSource('u1', 'r1', {
      url: 'https://x.example/a', publisher: 'P', excerpt: 'short',
    }, PROV)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addSource('u1', 'r1', {
      url: 'https://x.example/a', publisher: 'P', excerpt: 'a'.repeat(25),
      publishedAt: '2999-01-01',
    }, PROV)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.independentSource.create).not.toHaveBeenCalled();
  });

  it('confirm — agent-filed eyewitness REQUIRES the user\'s own statement', async () => {
    await expect(service.confirm('u1', 'r1', { type: 'FIRSTHAND_EYEWITNESS' }, { agentId: 'agent-1' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.confirm('u1', 'r1', { type: 'FIRSTHAND_EYEWITNESS', note: 'nearby' }, { agentId: 'agent-1' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.intelConfirmation.upsert).not.toHaveBeenCalled();

    // with the user's verbatim testimony it files — with agent provenance stamped
    await service.confirm('u1', 'r1', {
      type: 'FIRSTHAND_EYEWITNESS',
      note: 'I was standing on the corner when the transformer blew — I saw the arc myself.',
    }, { agentId: 'agent-1' });
    const data = prisma.intelConfirmation.upsert.mock.calls[0][0].create;
    expect(data.viaAgentId).toBe('agent-1');
    expect(data.type).toBe('FIRSTHAND_EYEWITNESS');
  });

  it('confirm — human path is unchanged (no agentId → no statement requirement)', async () => {
    await service.confirm('u1', 'r1', { type: 'FIRSTHAND_EYEWITNESS' });
    expect(prisma.intelConfirmation.upsert).toHaveBeenCalled();
    expect(prisma.intelConfirmation.upsert.mock.calls[0][0].create.viaAgentId).toBeUndefined();
  });

  it('requestCorroboration — flags UNVERIFIED reports, idempotent, refuses verified', async () => {
    const tx = {
      intelReport: { update: jest.fn(async () => ({ id: 'r1', corroborationRequestedAt: new Date() })) },
      outboxEvent: { create: jest.fn(async ({ data }: any) => data) },
    };
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => fn(tx));
    const out = await service.requestCorroboration('u1', 'r1');
    expect(out.requested).toBe(true);
    expect(out.already).toBe(false);
    expect(tx.intelReport.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ corroborationRequestedAt: expect.any(Date) }),
    }));
    // the request fans out — needs_corroboration lands on the event stream
    expect(tx.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: 'intel.report.corroboration_requested' }),
    }));

    // already flagged → already:true, no second write
    prisma.intelReport.findFirst.mockResolvedValue({ ...report, corroborationRequestedAt: new Date() });
    const again = await service.requestCorroboration('u1', 'r1');
    expect(again.already).toBe(true);

    // verified reports are out of scope for corroboration requests
    prisma.intelReport.findFirst.mockResolvedValue({ ...report, verificationStatus: 'VERIFIED' });
    await expect(service.requestCorroboration('u1', 'r1'))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('history — one audit trail across all five credibility streams', async () => {
    prisma.verificationDecision.findMany.mockResolvedValue([
      { id: 'd1', fromStatus: 'UNVERIFIED', toStatus: 'CORROBORATED', rationale: 'x', createdAt: new Date(), decider: { handle: 'mod', role: 'MODERATOR' } },
    ]);
    prisma.verificationReview.findMany.mockResolvedValue([{ id: 'v1', kind: 'AI_FLAG', status: 'PENDING' }]);
    prisma.intelConfirmation.findMany.mockResolvedValue([
      { id: 'c1', type: 'FIRSTHAND_EYEWITNESS', user: { handle: 'u1' }, viaAgent: { name: 'A', provider: 'claude' } },
    ]);
    prisma.independentSource.findMany.mockResolvedValue([
      { id: 's1', url: 'https://x', relationship: 'SUPPORTS', agent: { name: 'A' }, submittedBy: { handle: 'u1' } },
    ]);
    prisma.agentAssessment.findMany.mockResolvedValue([
      { id: 'a1', stance: 'SUPPORTS', agent: { name: 'A' }, user: { handle: 'u1' } },
    ]);
    const out = await service.history('r1');
    expect(out.decisions).toHaveLength(1);
    expect(out.confirmations[0].label).toBe('AI_PREPARED_HUMAN_APPROVED');
    expect(out.independentSources[0].label).toBe('AI_ASSISTED');
    expect(out.assessments[0].label).toBe('AI_ASSISTED_ASSESSMENT');
    expect(out.note).toContain('Only decisions transition official status');
  });

  it('explain — sources + assessments surface as labelled signals in the public rationale', async () => {
    prisma.independentSource.groupBy.mockResolvedValue([
      { relationship: 'SUPPORTS', _count: 2 }, { relationship: 'CONTRADICTS', _count: 1 },
    ]);
    prisma.agentAssessment.count.mockResolvedValue(3);
    const out = await service.explain('r1');
    const text = out.reasons.join(' ');
    expect(text).toContain('2 independent sources filed in support — sources are signals, not verification');
    expect(text).toContain('1 independent source contradict');
    expect(text).toContain('3 AI-assisted assessments on file');
    expect(out.independentSources).toEqual({ SUPPORTS: 2, CONTRADICTS: 1 });
  });
});
