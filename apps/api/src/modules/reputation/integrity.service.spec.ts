/**
 * Integrity engine — adversarial coverage: detector sweeps, risk-level
 * thresholds, delayed-confirmation holds, once-only violation reversal,
 * appeal overturn restoring points, and the no-punishment-without-
 * confirmation invariant.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { IntegrityService } from './integrity.service';

const NOW = new Date('2027-01-10T00:00:00Z');
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

const flag = (userId: string, type: string, over: Record<string, unknown> = {}) => ({
  id: `f-${type}-${userId}`, userId, flagType: type, status: 'OPEN',
  dedupeKey: `${type}:${userId}`, details: {}, createdAt: NOW, ...over,
});

function makePrisma(over: {
  flags?: any[];
  reports?: any[];
  contributions?: any[];
  transactions?: any[];
  campaigns?: any[];
  accounts?: any[];
  violations?: any[];
  holds?: any[];
  appeals?: any[];
  users?: any[];
  configValue?: Record<string, unknown>;
}) {
  const flags = over.flags ?? [];
  const contributions = over.contributions ?? [];
  const transactions = over.transactions ?? [];
  const violations = over.violations ?? [];
  const holds = over.holds ?? [];
  const appeals = over.appeals ?? [];
  const assessments: any[] = [];
  const outbox: any[] = [];
  const audits: any[] = [];
  const accounts = new Map((over.accounts ?? []).map((a) => [a.userId, { ...a }]));

  const prisma: any = {
    reputationRule: {
      findUnique: async ({ where }: any) =>
        where.key === 'integrity:scoring' ? { key: where.key, value: over.configValue ?? {} } : null,
      upsert: async ({ create }: any) => create,
    },
    reputationFlag: {
      findMany: async ({ where }: any) => flags.filter((f: any) =>
        (!where?.userId || f.userId === where.userId) &&
        (!where?.status?.in || where.status.in.includes(f.status)) &&
        (typeof where?.status !== 'string' || f.status === where.status)),
      findUnique: async ({ where }: any) => flags.find((f: any) => f.id === where.id) ?? null,
      upsert: async ({ where, create, update }: any) => {
        const ex = flags.find((f: any) => f.dedupeKey === where.dedupeKey);
        if (ex) { Object.assign(ex, update); return ex; }
        const row = { id: `f-${where.dedupeKey}`, status: 'OPEN', createdAt: NOW, ...create };
        flags.push(row); return row;
      },
      updateMany: async ({ where, data }: any) => {
        for (const f of flags) {
          if (where.id?.in?.includes(f.id) && where.status?.in?.includes(f.status)) Object.assign(f, data);
        }
      },
    },
    intelReport: {
      findMany: async ({ where }: any) => (over.reports ?? []).filter((r: any) =>
        (!where?.createdAt?.gte || r.createdAt >= where.createdAt.gte) &&
        (!where?.id?.in || where.id.in.includes(r.id)) &&
        (!where?.authorId || r.authorId)),
    },
    civicContribution: {
      findMany: async ({ where }: any) => contributions.filter((c: any) =>
        (!where?.contributionType || c.contributionType === where.contributionType) &&
        (!where?.createdAt?.gte || c.createdAt >= where.createdAt.gte) &&
        (!where?.sourceId?.not === undefined || c.sourceId != null)),
      findFirst: async ({ where }: any) => contributions.find((c: any) =>
        (!where?.id || c.id === where.id) &&
        (!where?.userId || c.userId === where.userId) &&
        (!where?.status || c.status === where.status)) ?? null,
      findUnique: async ({ where }: any) => contributions.find((c: any) => c.id === where.id) ?? null,
      update: async ({ where, data }: any) => {
        const c = contributions.find((x: any) => x.id === where.id);
        Object.assign(c, data); return c;
      },
      groupBy: async ({ by, where }: any) => {
        const map = new Map<string, { n: number; sum: number }>();
        for (const c of contributions) {
          if (where?.status && c.status !== where.status) continue;
          if (where?.awardedPoints?.gt !== undefined && !(c.awardedPoints > where.awardedPoints.gt)) continue;
          if (where?.awardedPoints === 0 && c.awardedPoints !== 0) continue;
          if (where?.createdAt?.gte && c.createdAt < where.createdAt.gte) continue;
          if (where?.createdAt?.lt && c.createdAt >= where.createdAt.lt) continue;
          const e = map.get(c.userId) ?? { n: 0, sum: 0 };
          e.n += 1; e.sum += c.awardedPoints; map.set(c.userId, e);
        }
        return [...map.entries()].map(([userId, e]) => ({
          userId, _count: { _all: e.n }, _sum: { awardedPoints: e.sum },
        }));
      },
    },
    intelPointTransaction: {
      groupBy: async ({ where }: any) => {
        const rows = transactions.filter((t: any) =>
          (!where?.userId || t.userId === where.userId) &&
          (!where?.transactionType?.in || where.transactionType.in.includes(t.transactionType)) &&
          (typeof where?.transactionType !== 'string' || t.transactionType === where.transactionType));
        const key = (t: any) => `${t.userId}:${t.transactionType}`;
        const map = new Map<string, { n: number; sum: number }>();
        for (const t of rows) {
          const e = map.get(key(t)) ?? { n: 0, sum: 0 };
          e.n += 1; e.sum += t.amount; map.set(key(t), e);
        }
        return [...map.entries()].map(([k, e]) => {
          const [userId, transactionType] = k.split(':');
          return { userId, transactionType, _count: { _all: e.n }, _sum: { amount: e.sum } };
        });
      },
      findFirst: async ({ where }: any) => transactions.find((t: any) =>
        (!where?.contributionId || t.contributionId === where.contributionId) &&
        (!where?.transactionType || t.transactionType === where.transactionType)) ?? null,
      create: async ({ data }: any) => {
        if (transactions.some((t: any) => t.idempotencyKey === data.idempotencyKey)) {
          const e = new Error('dup') as Error & { code: string }; e.code = 'P2002'; throw e;
        }
        const row = { id: `tx-${transactions.length}`, ...data };
        transactions.push(row); return row;
      },
    },
    reputationAccount: {
      updateMany: async ({ where, data }: any) => {
        const a = accounts.get(where.userId);
        if (a) for (const [k, v] of Object.entries(data)) {
          a[k] = typeof v === 'object' && v !== null && 'increment' in (v as any)
            ? (a[k] ?? 0) + (v as any).increment : v;
        }
      },
      upsert: async ({ where }: any) => {
        if (!accounts.has(where.userId)) accounts.set(where.userId, { userId: where.userId, availablePoints: 0, lifetimeEarned: 0, version: 0 });
        return accounts.get(where.userId);
      },
      update: async ({ where, data }: any) => {
        const a = accounts.get(where.userId);
        if (a) for (const [k, v] of Object.entries(data)) {
          a[k] = typeof v === 'object' && v !== null && 'increment' in (v as any)
            ? (a[k] ?? 0) + (v as any).increment : v;
        }
        return a;
      },
      findUnique: async ({ where }: any) => accounts.get(where.userId) ?? null,
      _map: accounts,
    },
    integrityAssessment: {
      create: async ({ data }: any) => { assessments.push(data); return data; },
      findFirst: async ({ where }: any) =>
        assessments.filter((a: any) => a.userId === where.userId).at(-1) ?? null,
      findMany: async ({ where }: any) =>
        assessments.filter((a: any) => !where?.userId?.in || where.userId.in.includes(a.userId)),
    },
    integrityViolation: {
      create: async ({ data }: any) => {
        const row = { id: `vio-${violations.length}`, state: 'CONFIRMED', confirmedAt: NOW, ...data };
        violations.push(row); return row;
      },
      findUnique: async ({ where }: any) => violations.find((v: any) => v.id === where.id) ?? null,
      findMany: async () => violations,
      update: async ({ where, data }: any) => {
        const v = violations.find((x: any) => x.id === where.id);
        Object.assign(v, data); return v;
      },
    },
    rewardHold: {
      findUnique: async ({ where }: any) => holds.find((h: any) => h.id === where.id) ?? null,
      findMany: async ({ where }: any) => holds.filter((h: any) =>
        (!where?.userId || h.userId === where.userId) &&
        (!where?.status || h.status === where.status) &&
        (!where?.releaseAt?.lte || h.releaseAt <= where.releaseAt.lte)),
      update: async ({ where, data }: any) => {
        const h = holds.find((x: any) => x.id === where.id);
        Object.assign(h, data); return h;
      },
      create: async ({ data }: any) => { holds.push({ id: `h-${holds.length}`, status: 'HELD', ...data }); },
    },
    appeal: {
      create: async ({ data }: any) => { appeals.push({ id: `ap-${appeals.length}`, status: 'OPEN', ...data }); return appeals.at(-1); },
      findUnique: async ({ where }: any) => {
        const a = appeals.find((x: any) => x.id === where.id);
        return a ? { ...a, integrityViolation: violations.find((v: any) => v.id === a.integrityViolationId) ?? null } : null;
      },
      findMany: async ({ where }: any) => appeals.filter((a: any) =>
        (!where?.userId || a.userId === where.userId)),
      update: async ({ where, data }: any) => {
        const a = appeals.find((x: any) => x.id === where.id);
        Object.assign(a, data); return a;
      },
    },
    campaign: {
      findMany: async ({ where }: any) => (over.campaigns ?? []).filter((c: any) =>
        (!where?.status || c.status === where.status) &&
        (!where?.pointMultiplier?.gt || c.pointMultiplier > where.pointMultiplier.gt)),
    },
    user: { findUnique: async ({ where }: any) => (over.users ?? [{ id: where.id, handle: 'member' }]).find((u: any) => u.id === where.id) ?? null },
    outboxEvent: { create: async ({ data }: any) => { outbox.push(data); } },
    auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
    $transaction: async (fn: any) => fn(prisma),
    _flags: flags, _contributions: contributions, _transactions: transactions,
    _violations: violations, _holds: holds, _appeals: appeals,
    _assessments: assessments, _outbox: outbox, _audits: audits, _accounts: accounts,
  };
  return prisma;
}

const trust = { recompute: jest.fn(async () => ({})) };
const ranks = { evaluate: jest.fn(async () => ({})) };
const svc = (p: ReturnType<typeof makePrisma>) => new IntegrityService(p as never, trust as never, ranks as never);
const admin = { id: 'adm-1', handle: 'super' } as never;

const contribution = (id: string, userId: string, over: Record<string, unknown> = {}) => ({
  id, userId, contributionType: 'REPORT_SUBMITTED', status: 'EVALUATED',
  awardedPoints: 10, createdAt: days(1), ...over,
});

describe('IntegrityService', () => {
  beforeEach(() => { trust.recompute.mockClear(); ranks.evaluate.mockClear(); });

  // ---- detectors -----------------------------------------------------

  it('duplicate-content farming flags the author — never auto-punishes', async () => {
    const reports = [1, 2, 3].map((i) => ({
      id: `r-${i}`, authorId: 'u-farm', title: 'Flooding on Main Street',
      description: 'Water is rising on Main Street.', createdAt: days(1),
    }));
    const prisma = makePrisma({ reports });
    await svc(prisma).scan(NOW);
    const dup = prisma._flags.filter((f: any) => f.flagType === 'DUPLICATE_SUBMISSION');
    expect(dup).toHaveLength(1);
    expect(dup[0].userId).toBe('u-farm');
    expect(dup[0].status).toBe('OPEN'); // advisory — a human still decides
  });

  it('sustained mutual-validation pair flags REPEATED_RELATIONSHIP', async () => {
    const contributions = [1, 2, 3, 4].map((i) => contribution(`c-${i}`, 'u-val', {
      contributionType: 'VALIDATION_CONFIRMED', sourceId: `r-${i}`,
    }));
    const reports = [1, 2, 3, 4].map((i) => ({ id: `r-${i}`, authorId: 'u-author' }));
    const prisma = makePrisma({ contributions, reports });
    await svc(prisma).scan(NOW);
    const rel = prisma._flags.filter((f: any) => f.flagType === 'REPEATED_RELATIONSHIP');
    expect(rel).toHaveLength(1);
    expect(rel[0].details.counterparty).toBe('u-author');
  });

  it('repeatedly reversed rewards flag REVERSAL_PATTERN', async () => {
    const transactions = [
      ...[1, 2, 3].map((i) => ({ id: `r-${i}`, userId: 'u-x', transactionType: 'REVERSAL', amount: -5, idempotencyKey: `rv${i}` })),
      ...[1, 2].map((i) => ({ id: `e-${i}`, userId: 'u-x', transactionType: 'EARNED', amount: 5, idempotencyKey: `en${i}` })),
    ];
    const prisma = makePrisma({ transactions });
    await svc(prisma).scan(NOW);
    expect(prisma._flags.some((f: any) => f.flagType === 'REVERSAL_PATTERN' && f.userId === 'u-x')).toBe(true);
  });

  it('campaign-window burst flags CAMPAIGN_ABUSE only inside multiplier campaigns', async () => {
    const campaigns = [
      { id: 'c1', key: 'boosted', status: 'ACTIVE', pointMultiplier: 3, startsAt: days(5), endsAt: new Date(NOW.getTime() + 86_400_000) },
      { id: 'c2', key: 'plain', status: 'ACTIVE', pointMultiplier: 1, startsAt: days(5), endsAt: new Date(NOW.getTime() + 86_400_000) },
    ];
    const contributions = Array.from({ length: 9 }, (_, i) =>
      contribution(`cb-${i}`, 'u-burst', { createdAt: days(2) }));
    const prisma = makePrisma({ campaigns, contributions });
    await svc(prisma).scan(NOW);
    const abuse = prisma._flags.filter((f: any) => f.flagType === 'CAMPAIGN_ABUSE');
    expect(abuse).toHaveLength(1);
    expect(abuse[0].details.campaignKey).toBe('boosted');
  });

  it('repeated zero-award contributions flag LOW_QUALITY_PATTERN', async () => {
    const contributions = Array.from({ length: 6 }, (_, i) =>
      contribution(`z-${i}`, 'u-spam', { awardedPoints: 0 }));
    const prisma = makePrisma({ contributions });
    await svc(prisma).scan(NOW);
    expect(prisma._flags.some((f: any) => f.flagType === 'LOW_QUALITY_PATTERN' && f.userId === 'u-spam')).toBe(true);
  });

  it('anomalous admin corrections flag ADMIN_MANIPULATION — admins are reviewed too', async () => {
    const transactions = [1, 2, 3].map((i) => ({
      id: `a-${i}`, userId: 'u-t', transactionType: 'ADMIN_CORRECTION', amount: 100, idempotencyKey: `ac${i}`, actorRef: 'adm-9',
    }));
    const prisma = makePrisma({ transactions });
    await svc(prisma).scan(NOW);
    expect(prisma._flags.some((f: any) => f.flagType === 'ADMIN_MANIPULATION')).toBe(true);
  });

  it('a clean account earns no flags — not every rejected report is malicious', async () => {
    const prisma = makePrisma({
      contributions: [contribution('ok-1', 'u-clean'), contribution('ok-2', 'u-clean', { awardedPoints: 0 })],
    });
    await svc(prisma).scan(NOW);
    expect(prisma._flags).toHaveLength(0);
  });

  // ---- risk assessment ------------------------------------------------

  it('weighted signals roll up into WATCH → the deferred-award gate engages', async () => {
    const prisma = makePrisma({
      flags: [
        flag('u-risk', 'REPEATED_RELATIONSHIP'),
        flag('u-risk', 'RECIPROCAL_VALIDATION'),
      ],
      accounts: [{ userId: 'u-risk', integrityHold: false }],
    });
    const a = await svc(prisma).assess('u-risk', NOW);
    expect(a.riskScore).toBe(50); // 25 + 25
    expect(a.level).toBe('WATCH');
    expect(prisma._accounts.get('u-risk')?.integrityHold).toBe(true);
    expect(prisma._assessments).toHaveLength(1);
  });

  it('a single weak signal keeps the account CLEAR of holds — provisional ≠ convicted', async () => {
    const prisma = makePrisma({ flags: [flag('u-mild', 'SOURCE_CAP_TRIP')] });
    const a = await svc(prisma).assess('u-mild', NOW);
    expect(a.level).toBe('CLEAR');
    expect(a.provisional).toBe(true);
    expect(prisma._accounts.get('u-mild')).toBeUndefined();
  });

  // ---- reward holds ---------------------------------------------------

  it('release posts the deferred award idempotently + notifies', async () => {
    const holds = [{
      id: 'h-1', contributionId: 'c-1', userId: 'u-1', points: 10,
      reason: 'watch', status: 'HELD', releaseAt: days(1),
    }];
    const prisma = makePrisma({
      holds,
      contributions: [contribution('c-1', 'u-1', { awardedPoints: 0 })],
      accounts: [{ userId: 'u-1', availablePoints: 0, lifetimeEarned: 0 }],
    });
    const res = await svc(prisma).releaseHold(admin, 'h-1');
    expect(res.released).toBe(true);
    expect(holds[0].status).toBe('RELEASED');
    const earn = prisma._transactions.find((t: any) => t.idempotencyKey === 'hold:h-1');
    expect(earn.amount).toBe(10);
    // Releasing twice is refused — the hold closed.
    await expect(svc(prisma).releaseHold(admin, 'h-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('denial keeps the award at zero — a note is required', async () => {
    const holds = [{ id: 'h-2', contributionId: 'c-2', userId: 'u-1', points: 5, reason: 'watch', status: 'HELD' }];
    const prisma = makePrisma({ holds });
    await expect(svc(prisma).denyHold(admin, 'h-2', ' ')).rejects.toBeInstanceOf(BadRequestException);
    await svc(prisma).denyHold(admin, 'h-2', 'confirmed spam burst');
    expect(holds[0].status).toBe('DENIED');
    expect(prisma._transactions).toHaveLength(0); // points never posted
    expect(prisma._audits.some((a: any) => a.action === 'integrity.hold_deny')).toBe(true);
  });

  it('sweepHolds auto-releases only overdue holds', async () => {
    const holds = [
      { id: 'h-old', contributionId: 'c-1', userId: 'u-1', points: 5, reason: 'watch', status: 'HELD', releaseAt: days(1) },
      { id: 'h-new', contributionId: 'c-2', userId: 'u-1', points: 5, reason: 'watch', status: 'HELD', releaseAt: new Date(NOW.getTime() + 86_400_000) },
    ];
    const prisma = makePrisma({
      holds,
      contributions: [contribution('c-1', 'u-1'), contribution('c-2', 'u-1')],
      accounts: [{ userId: 'u-1', availablePoints: 0, lifetimeEarned: 0 }],
    });
    const released = await svc(prisma).sweepHolds(NOW);
    expect(released).toEqual(['h-old']);
    expect(holds[1].status).toBe('HELD');
  });

  // ---- violations -----------------------------------------------------

  it('confirmViolation reverses listed contributions once, resolves flags, notifies, recalculates', async () => {
    const contributions = [contribution('c-1', 'u-bad', { awardedPoints: 10 })];
    const transactions = [{ id: 'e-1', userId: 'u-bad', transactionType: 'EARNED', amount: 10, contributionId: 'c-1', idempotencyKey: 'earn:c-1' }];
    const flags = [flag('u-bad', 'RECIPROCAL_VALIDATION', { id: 'f-1' })];
    const prisma = makePrisma({
      contributions, transactions, flags,
      accounts: [{ userId: 'u-bad', availablePoints: 10, confirmedValidations: 1 }],
    });
    const v = await svc(prisma).confirmViolation(admin, {
      userId: 'u-bad', kind: 'RECIPROCAL_VALIDATION',
      note: 'confirmed mutual-validation ring', contributionIds: ['c-1'], flagIds: ['f-1'],
    });
    expect(v.pointsReversed).toBe(10);
    // Original preserved; compensating REVERSAL appended.
    const rev = prisma._transactions.find((t: any) => t.idempotencyKey === 'violation-reverse:c-1');
    expect(rev.transactionType).toBe('REVERSAL');
    expect(rev.amount).toBe(-10);
    expect(rev.reversalOfId).toBe('e-1');
    expect(contributions[0].status).toBe('VOIDED');
    expect(flags[0].status).toBe('RESOLVED');
    expect(prisma._outbox.some((e: any) => e.eventType === 'integrity.violation')).toBe(true);
    expect(prisma._audits.some((a: any) => a.action === 'integrity.violation_confirm')).toBe(true);
    expect(trust.recompute).toHaveBeenCalledWith('u-bad');
    expect(ranks.evaluate).toHaveBeenCalledWith('u-bad');
  });

  it('already-voided contributions are skipped — reversal is once-only', async () => {
    const contributions = [contribution('c-1', 'u-bad', { status: 'VOIDED' })];
    const prisma = makePrisma({ contributions });
    const v = await svc(prisma).confirmViolation(admin, {
      userId: 'u-bad', kind: 'OTHER', note: 'already handled', contributionIds: ['c-1'],
    });
    expect(v.pointsReversed).toBe(0);
    expect(prisma._transactions).toHaveLength(0);
  });

  it('violation requires a note and a real kind — no silent penalties', async () => {
    const prisma = makePrisma({});
    await expect(svc(prisma).confirmViolation(admin, { userId: 'u', kind: 'NOPE', note: 'x' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(prisma).confirmViolation(admin, { userId: 'u', kind: 'OTHER', note: ' ' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  // ---- appeals --------------------------------------------------------

  it('appeal filing requires standing + flips the violation to APPEALED', async () => {
    const violations = [{
      id: 'v-1', userId: 'u-1', kind: 'REVERSAL_PATTERN', severity: 'HIGH',
      state: 'CONFIRMED', pointsReversed: 30, note: 'x', evidence: {}, contributionIds: [], confirmedById: 'adm-1',
    }];
    const prisma = makePrisma({ violations });
    const ap = await svc(prisma).appeal('u-1', 'v-1', 'These reversals predate my honest work.');
    expect(ap.appealRef).toMatch(/^OI-A-/);
    expect(violations[0].state).toBe('APPEALED');
    // Someone else's violation cannot be appealed by me.
    await expect(svc(prisma).appeal('u-2', 'v-1', 'not mine to appeal.'))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('OVERTURNED restores points via compensating entry — history stays', async () => {
    const violations = [{
      id: 'v-1', userId: 'u-1', kind: 'REVERSAL_PATTERN', severity: 'HIGH',
      state: 'APPEALED', pointsReversed: 30, note: 'x', evidence: {}, contributionIds: [], confirmedById: 'adm-1',
    }];
    const appeals = [{ id: 'ap-1', userId: 'u-1', appealRef: 'OI-A-ABCDEF12', status: 'OPEN', integrityViolationId: 'v-1' }];
    const prisma = makePrisma({
      violations, appeals,
      accounts: [{ userId: 'u-1', availablePoints: 0 }],
    });
    const res = await svc(prisma).decideAppeal(admin, 'ap-1', 'OVERTURNED', 'evidence was circumstantial');
    expect(res.restored).toBe(30);
    expect(violations[0].state).toBe('OVERTURNED'); // record preserved
    const restore = prisma._transactions.find((t: any) => t.idempotencyKey === 'appeal-restore:v-1');
    expect(restore.transactionType).toBe('ADJUSTMENT');
    expect(restore.amount).toBe(30);
    // A decided appeal cannot be re-decided.
    await expect(svc(prisma).decideAppeal(admin, 'ap-1', 'OVERTURNED', 'again'))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('UPHELD keeps the reversal and marks the violation upheld', async () => {
    const violations = [{
      id: 'v-1', userId: 'u-1', kind: 'OTHER', severity: 'MEDIUM',
      state: 'APPEALED', pointsReversed: 5, note: 'x', evidence: {}, contributionIds: [], confirmedById: 'adm-1',
    }];
    const appeals = [{ id: 'ap-1', userId: 'u-1', appealRef: 'OI-A-00000000', status: 'OPEN', integrityViolationId: 'v-1' }];
    const prisma = makePrisma({ violations, appeals });
    await svc(prisma).decideAppeal(admin, 'ap-1', 'UPHELD', 'pattern confirmed by evidence');
    expect(violations[0].state).toBe('UPHELD');
    expect(prisma._transactions).toHaveLength(0);
    expect(prisma._outbox.some((e: any) => e.eventType === 'integrity.appeal_decision')).toBe(true);
  });

  // ---- member surface -------------------------------------------------

  it('myStatus exposes standing + appealable violations — never detector internals', async () => {
    const violations = [{
      id: 'v-1', userId: 'u-1', kind: 'LOW_QUALITY_PATTERN', severity: 'LOW',
      state: 'CONFIRMED', pointsReversed: 5, note: 'repeated empty reports', evidence: {}, contributionIds: [], confirmedById: 'adm-1',
    }];
    const holds = [{ id: 'h-1', userId: 'u-1', points: 8, status: 'HELD', reason: 'x', releaseAt: NOW, createdAt: NOW }];
    const prisma = makePrisma({ violations, holds, flags: [flag('u-1', 'RATE_SPIKE')] });
    const s = await svc(prisma).myStatus('u-1');
    expect(s.level).toBeDefined();
    expect(s.deferredPoints).toBe(8);
    expect(s.violations[0].label).toBe('repeated non-qualifying contributions');
    expect(s.violations[0].appealable).toBe(true);
    // No detector internals leak.
    const json = JSON.stringify(s);
    expect(json).not.toContain('minIdentical');
    expect(json).not.toContain('threshold');
    expect(json).not.toContain('flagType');
  });
});
