import { TrustService } from './trust.service';

/**
 * TrustService specs — the mock deliberately exposes ONLY the delegates the
 * engine legitimately needs. Any stray write (user roles, permissions,
 * moderation state) would TypeError — the absent delegates are the
 * no-authority assertion.
 */
function makePrisma(over: {
  reports?: any[];
  contributions?: any[];
  flags?: any[];
  assessments?: any[];
} = {}) {
  const assessments = [...(over.assessments ?? [])];
  const accountWrites: any[] = [];
  const tx: any = {
    reputationRule: { findUnique: jest.fn(async () => null) },
    intelReport: { findMany: jest.fn(async () => over.reports ?? []) },
    civicContribution: { findMany: jest.fn(async () => over.contributions ?? []) },
    reputationFlag: { findMany: jest.fn(async () => over.flags ?? []) },
    trustAssessment: {
      findFirst: jest.fn(async () => assessments[0] ?? null),
      create: jest.fn(async ({ data }: any) => {
        const row = { ...data, id: `ta-${assessments.length}`, computedAt: new Date() };
        assessments.unshift(row);
        return row;
      }),
    },
    reputationAccount: {
      upsert: jest.fn(async ({ update }: any) => { accountWrites.push(update); return update; }),
      update: jest.fn(),
      findUnique: jest.fn(),
    },
  };
  return {
    tx,
    assessments,
    accountWrites,
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    trustAssessment: tx.trustAssessment,
  };
}

const contrib = (type: string, status = 'EVALUATED', daysAgo = 1) => ({
  contributionType: type,
  status,
  sourceType: 'intel_report',
  sourceId: `src-${Math.random()}`,
  createdAt: new Date(Date.now() - daysAgo * 86_400_000),
});

describe('TrustService', () => {
  it('recompute persists a versioned assessment + mirrors the account', async () => {
    const prisma = makePrisma({
      reports: [
        { verificationStatus: 'VERIFIED', createdAt: new Date() },
        { verificationStatus: 'VERIFIED', createdAt: new Date() },
      ],
      contributions: [contrib('REPORT_SUBMITTED'), contrib('REPORT_VALIDATED')],
    });
    const svc = new TrustService(prisma as never);
    const out = await svc.recompute('u-1');
    expect(out.modelVersion).toBe('v1');
    expect(prisma.tx.trustAssessment.create).toHaveBeenCalled();
    // The account mirror carries label + provisional — no authority fields
    // exist on the write (and no delegate would have accepted them).
    expect(prisma.accountWrites[0]).toMatchObject({
      trustLabel: expect.any(String),
      trustProvisional: expect.any(Boolean),
    });
  });

  it('assess serves a fresh snapshot instead of recomputing', async () => {
    const fresh = { id: 'ta-old', computedAt: new Date(), label: 'Established' };
    const prisma = makePrisma({ assessments: [fresh] });
    const svc = new TrustService(prisma as never);
    const out = await svc.assess('u-1');
    expect(out.id).toBe('ta-old');
    expect(prisma.tx.trustAssessment.create).not.toHaveBeenCalled();
  });

  it('a new user explains themselves as provisional + reviewable', async () => {
    const prisma = makePrisma();
    const svc = new TrustService(prisma as never);
    const out = await svc.explain('u-new');
    expect(out.score).toBeNull();
    expect(out.label).toBe('New Record');
    expect(out.provisional).toBe(true);
    expect(out.reviewPath.kind).toBe('APPEAL');
    // Explainability — factors exist and are human-readable.
    expect(out.factors.length).toBeGreaterThan(0);
    expect(out.factors[0].summary).toContain('history');
  });

  it('fabrication evidence drives a negative factor, not deletion', async () => {
    const prisma = makePrisma({
      reports: [
        { verificationStatus: 'FALSE_OR_RETRACTED', createdAt: new Date() },
      ],
      contributions: [
        contrib('REPORT_SUBMITTED', 'VOIDED'),
        contrib('REPORT_VALIDATED', 'VOIDED'),
      ],
    });
    const svc = new TrustService(prisma as never);
    const out = await svc.explain('u-1');
    const fab = out.factors.find((f) => f.key === 'fabrication');
    expect(fab?.direction).toBe('negative');
  });
});
