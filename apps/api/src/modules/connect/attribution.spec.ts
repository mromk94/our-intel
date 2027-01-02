import type { User } from '@prisma/client';
import { InteractionsService, provenanceStamp } from '../interactions/interactions.service';
import { IntelService } from '../intel/intel.service';
import { ConnectAgentsService } from './agents.service';

const user = { id: 'u-1', role: 'USER' } as User;
const other = { id: 'u-2', role: 'USER' } as User;

/* ------------------------------------------------------------------ */
/* provenanceStamp — the four categories, server-derived               */
/* ------------------------------------------------------------------ */

describe('provenanceStamp — attribution categories', () => {
  it('no agent context → HUMAN, no agent link', () => {
    expect(provenanceStamp()).toEqual({ authoredVia: 'HUMAN', authorAgentId: null });
    expect(provenanceStamp({ approved: true })).toEqual({ authoredVia: 'HUMAN', authorAgentId: null });
  });

  it('agent + user approval → AI_PREPARED_HUMAN_APPROVED', () => {
    expect(provenanceStamp({ agentId: 'ag-1', approved: true }))
      .toEqual({ authoredVia: 'AI_PREPARED_HUMAN_APPROVED', authorAgentId: 'ag-1' });
  });

  it('agent without approval → AGENT_SUBMITTED (delegated authorization)', () => {
    expect(provenanceStamp({ agentId: 'ag-1' }))
      .toEqual({ authoredVia: 'AGENT_SUBMITTED', authorAgentId: 'ag-1' });
    expect(provenanceStamp({ agentId: 'ag-1', approved: false }))
      .toEqual({ authoredVia: 'AGENT_SUBMITTED', authorAgentId: 'ag-1' });
  });

  it('scheduled agent run → AGENT_SCHEDULED, outranking approval', () => {
    expect(provenanceStamp({ agentId: 'ag-1', scheduled: true }))
      .toEqual({ authoredVia: 'AGENT_SCHEDULED', authorAgentId: 'ag-1' });
    expect(provenanceStamp({ agentId: 'ag-1', scheduled: true, approved: true }))
      .toEqual({ authoredVia: 'AGENT_SCHEDULED', authorAgentId: 'ag-1' });
  });
});

/* ------------------------------------------------------------------ */
/* InteractionsService — stamping on community writes                  */
/* ------------------------------------------------------------------ */

function interactionsSvc() {
  const prisma: any = {
    intelReport: {
      findFirst: jest.fn().mockResolvedValue({ id: 'r1' }),
      findUnique: jest.fn().mockResolvedValue({ authorId: 'a1', lifecycle: 'PUBLISHED' }),
    },
    comment: {
      findFirst: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'cm1' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    reaction: { upsert: jest.fn().mockResolvedValue({ id: 'rx1' }), deleteMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    bookmark: { upsert: jest.fn().mockResolvedValue({ id: 'bm1' }), deleteMany: jest.fn() },
    repost: { upsert: jest.fn(), deleteMany: jest.fn(), findUnique: jest.fn() },
    intelConfirmation: { findUnique: jest.fn() },
    userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
    communityRestriction: { findMany: jest.fn().mockResolvedValue([]) },
    contentReport: { create: jest.fn() },
    outboxEvent: { create: jest.fn() },
    reputationEvent: { create: jest.fn() },
    civicContribution: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'cc-1', createdAt: new Date() })),
      findUnique: jest.fn(), findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0), update: jest.fn(),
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
      updateMany: jest.fn(), findUnique: jest.fn(async () => null),
    },
    $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(prisma)),
  };
  return { svc: new InteractionsService(prisma as never), prisma };
}

describe('InteractionsService — provenance stamping', () => {
  it('comments posted by an approved agent carry AI_PREPARED_HUMAN_APPROVED', async () => {
    const { svc, prisma } = interactionsSvc();
    await svc.addComment('r1', user, { body: 'agent-drafted comment' },
      { agentId: 'ag-1', approved: true });
    expect(prisma.comment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          authoredVia: 'AI_PREPARED_HUMAN_APPROVED',
          authorAgentId: 'ag-1',
        }),
      }),
    );
  });

  it('comments posted by a delegated agent carry AGENT_SUBMITTED', async () => {
    const { svc, prisma } = interactionsSvc();
    await svc.addComment('r1', user, { body: 'autonomous comment' }, { agentId: 'ag-1' });
    expect(prisma.comment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ authoredVia: 'AGENT_SUBMITTED', authorAgentId: 'ag-1' }),
      }),
    );
  });

  it('human comments default to HUMAN — no agent, no stamp', async () => {
    const { svc, prisma } = interactionsSvc();
    await svc.addComment('r1', user, { body: 'typed it myself' });
    expect(prisma.comment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ authoredVia: 'HUMAN', authorAgentId: null }),
      }),
    );
  });

  it('reactions carry the stamp through the upsert create arm', async () => {
    const { svc, prisma } = interactionsSvc();
    await svc.react('REPORT', 'r1', 'UPVOTE', user, { agentId: 'ag-1', scheduled: true });
    expect(prisma.reaction.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ authoredVia: 'AGENT_SCHEDULED', authorAgentId: 'ag-1' }),
      }),
    );
  });

  it('bookmarks carry the stamp', async () => {
    const { svc, prisma } = interactionsSvc();
    await svc.bookmark('r1', user, { agentId: 'ag-1' });
    expect(prisma.bookmark.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ authoredVia: 'AGENT_SUBMITTED', authorAgentId: 'ag-1' }),
      }),
    );
  });
});

/* ------------------------------------------------------------------ */
/* IntelService — serialization, tamper-resistance, anonymity          */
/* ------------------------------------------------------------------ */

function intelSvc(report: Record<string, unknown> | null) {
  const tx = {
    intelReport: { update: jest.fn() },
    intelRevision: { create: jest.fn() },
    outboxEvent: { create: jest.fn() },
    reputationEvent: { create: jest.fn() },
    civicContribution: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'cc-1', createdAt: new Date() })),
      findMany: jest.fn(async () => []), findUnique: jest.fn(),
      count: jest.fn(async () => 0), update: jest.fn(),
    },
    reputationRule: { findMany: jest.fn(async () => []) },
    reputationFlag: { upsert: jest.fn() },
    intelPointTransaction: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'pt-1', createdAt: new Date() })),
      findFirst: jest.fn(async () => null),
    },
    reputationAccount: {
      upsert: jest.fn(async ({ where }: any) => ({
        userId: where.userId, availablePoints: 0, lifetimeEarned: 0,
        currentStreak: 0, lastContributionAt: null, version: 0,
      })),
      update: jest.fn(async ({ data }: any) => data),
      updateMany: jest.fn(), findUnique: jest.fn(async () => null),
    },
  };
  const prisma = {
    intelReport: {
      findFirst: jest.fn().mockResolvedValue(report),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    },
    // Geo delegates feed normalizeGeo — area 'aa-1' → country 'c-1'.
    landmark: { findUnique: jest.fn().mockResolvedValue(null) },
    locality: { findUnique: jest.fn().mockResolvedValue(null) },
    administrativeArea: { findUnique: jest.fn().mockResolvedValue({ countryId: 'c-1' }) },
    intelRevision: { findMany: jest.fn().mockResolvedValue([]) },
    userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
    communityRestriction: { findMany: jest.fn().mockResolvedValue([]) },
    intelCategory: { findUnique: jest.fn().mockResolvedValue({ isActive: true }) },
    intelSubcategory: { findUnique: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn().mockResolvedValue([{ ok: true }]),
    $executeRaw: jest.fn(),
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const svc = new IntelService(
    prisma as never,
    { assertAccess: jest.fn() } as never,
    { viewerState: jest.fn() } as never,
    { escalateIfSensitive: jest.fn().mockResolvedValue(null) } as never,
  );
  return { svc, prisma, tx };
}

const publishedDraft = {
  id: 'r-1', publicRef: 'OI-2026-0009', authorId: 'u-1', lifecycle: 'DRAFT',
  description: 'A sufficiently long description of the observed event.',
  countryId: 'c-1', categoryId: 'cat-1', subcategoryId: null,
  adminAreaId: 'aa-1', localityId: null, deletedAt: null,
  anonymousDisplay: false, authoredVia: 'AI_ASSISTED', authorAgentId: 'ag-1',
};

describe('IntelService — publish provenance finalization', () => {
  async function publishWith(provenance: unknown) {
    const { svc, prisma, tx } = intelSvc({ ...publishedDraft });
    prisma.intelReport.findFirst
      .mockResolvedValueOnce({ ...publishedDraft })
      .mockResolvedValueOnce({ ...publishedDraft, lifecycle: 'PUBLISHED', visibility: 'PUBLIC' });
    await svc.publish('r-1', user, provenance as never);
    return tx.intelReport.update;
  }

  it('agent + approval → AI_PREPARED_HUMAN_APPROVED on the report row', async () => {
    const update = await publishWith({ agentId: 'ag-1', approved: true });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ authoredVia: 'AI_PREPARED_HUMAN_APPROVED', authorAgentId: 'ag-1' }),
      }),
    );
  });

  it('agent without approval → AGENT_SUBMITTED', async () => {
    const update = await publishWith({ agentId: 'ag-1' });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ authoredVia: 'AGENT_SUBMITTED' }),
      }),
    );
  });

  it('scheduled agent run → AGENT_SCHEDULED', async () => {
    const update = await publishWith({ agentId: 'ag-1', scheduled: true });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ authoredVia: 'AGENT_SCHEDULED' }),
      }),
    );
  });

  it('human publish of an AI-assisted draft → AI_PREPARED_HUMAN_APPROVED', async () => {
    const update = await publishWith(undefined);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ authoredVia: 'AI_PREPARED_HUMAN_APPROVED' }),
      }),
    );
  });
});

describe('IntelService — attribution on anonymous reports', () => {
  const anonReport = {
    ...publishedDraft,
    lifecycle: 'PUBLISHED', visibility: 'PUBLIC',
    anonymousDisplay: true, authorId: 'u-1',
    author: { id: 'u-1', handle: 'ghost', profile: { displayName: 'Ghost' } },
    authorAgent: { id: 'ag-1', clientId: 'agt_x', name: 'Snoop', provider: 'custom' },
    authorAgentId: 'ag-1',
    country: { id: 'c-1' },
  };

  it('strips the filing agent alongside the author for other viewers', async () => {
    const { svc } = intelSvc({ ...anonReport });
    const res = (await svc.findOne('r-1', other)) as Record<string, unknown>;
    expect(res.authorAgent).toBeNull();
    expect(res.authorAgentId).toBeNull();
    // the provenance *category* survives — only the identity is hidden
    expect(res.authoredVia).toBeTruthy();
  });

  it('keeps the agent link for the author themselves', async () => {
    const { svc } = intelSvc({ ...anonReport });
    const res = (await svc.findOne('r-1', user)) as Record<string, unknown>;
    expect((res.authorAgent as { name: string }).name).toBe('Snoop');
  });

  it('strips editor + agent on revisions of anonymous reports', async () => {
    const { svc, prisma } = intelSvc({ id: 'r-1', authorId: 'u-1', lifecycle: 'PUBLISHED', anonymousDisplay: true });
    prisma.intelRevision.findMany.mockResolvedValue([
      {
        id: 'rv-1', editorId: 'u-1', authorAgentId: 'ag-1',
        editor: { handle: 'ghost' },
        authorAgent: { id: 'ag-1', name: 'Snoop' },
        diff: {},
      },
    ]);
    const res = await svc.revisions('r-1', other);
    expect(res.items[0]).toMatchObject({
      editor: null, editorId: null, authorAgent: null, authorAgentId: null,
    });
  });
});

/* ------------------------------------------------------------------ */
/* ConnectAgentsService — secret-hash containment + identity card      */
/* ------------------------------------------------------------------ */

describe('ConnectAgentsService — identity surface', () => {
  function agentsSvc() {
    const prisma = {
      connectAgent: { findUnique: jest.fn() },
    };
    return { svc: new ConnectAgentsService(prisma as never), prisma };
  }

  it('get() selects an explicit field set — never clientSecretHash', async () => {
    const { svc, prisma } = agentsSvc();
    prisma.connectAgent.findUnique.mockResolvedValue({ id: 'ag-1', name: 'A' });
    await svc.get('ag-1');
    const select = (prisma.connectAgent.findUnique.mock.calls[0][0] as { select: Record<string, boolean> }).select;
    expect(select).toBeTruthy();
    expect(select.clientSecretHash).toBeUndefined();
    expect(select.clientId).toBe(true);
    expect(select.developerId).toBe(true);
  });

  it('identity() exposes only attribution-safe fields', async () => {
    const { svc, prisma } = agentsSvc();
    prisma.connectAgent.findUnique.mockResolvedValue({ id: 'ag-1', name: 'A' });
    await svc.identity('ag-1');
    const select = (prisma.connectAgent.findUnique.mock.calls[0][0] as { select: Record<string, unknown> }).select;
    for (const k of ['id', 'clientId', 'name', 'provider', 'status']) {
      expect(select[k]).toBe(true);
    }
    for (const k of ['clientSecretHash', 'developerId', 'redirectUris', 'statusById']) {
      expect(select[k]).toBeUndefined();
    }
  });
});
