/**
 * PROMPT 17 — security, fairness and integrity audit suite.
 *
 * Adversarial coverage for the cross-cutting properties the feature
 * specs don't already pin: forged contribution events, delivery races,
 * ledger-authoritative projections, reversal traceability, correction
 * input validation and engine-award guards. Uses the same stateful-fake
 * style as ledger.spec — real invariants (P2002 on unique keys, atomic
 * increments, nothing deleted) are enforced, not mocked away.
 */
import { recordContribution, postTransaction, reverseForSource } from '../../common/ledger';
import { ReputationService } from './reputation.service';
import { RewardsService } from './rewards.service';
import { BadgesService } from './badges.service';

class P2002 extends Error {
  code = 'P2002';
}

function makeTx() {
  const contributions: any[] = [];
  const transactions: any[] = [];
  const outbox: any[] = [];
  const holds: any[] = [];
  const accounts = new Map<string, any>();
  let seq = 0;
  const nextId = (p: string) => `${p}-${++seq}`;

  const applyIncrements = (row: any, data: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'increment' in (v as any)) {
        row[k] = (row[k] ?? 0) + (v as any).increment;
      } else {
        row[k] = v;
      }
    }
    return row;
  };

  const tx: any = {
    civicContribution: {
      create: jest.fn(async ({ data }: any) => {
        if (contributions.some((c) => c.idempotencyKey === data.idempotencyKey)) throw new P2002();
        const row = { ...data, id: nextId('contrib'), createdAt: data.createdAt ?? new Date() };
        contributions.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: any) =>
        where.idempotencyKey
          ? contributions.find((c) => c.idempotencyKey === where.idempotencyKey) ?? null
          : contributions.find((c) => c.id === where.id) ?? null),
      findMany: jest.fn(async ({ where }: any) =>
        contributions.filter(
          (c) =>
            (!where.sourceType || c.sourceType === where.sourceType) &&
            (!where.sourceId || c.sourceId === where.sourceId) &&
            (!where.userId || c.userId === where.userId) &&
            (!where.contributionType || c.contributionType === where.contributionType) &&
            (!where.status || c.status === where.status),
        )),
      count: jest.fn(async ({ where }: any = {}) =>
        contributions.filter(
          (c) =>
            (!where?.sourceType || c.sourceType === where.sourceType) &&
            (!where?.sourceId || c.sourceId === where.sourceId) &&
            (!where?.userId || c.userId === where.userId) &&
            (!where?.contributionType || c.contributionType === where.contributionType) &&
            (!where?.status || c.status === where.status) &&
            (!where?.awardedPoints?.gt || c.awardedPoints > where.awardedPoints.gt) &&
            (!where?.createdAt?.gte || c.createdAt >= where.createdAt.gte),
        ).length),
      update: jest.fn(async ({ where, data }: any) =>
        applyIncrements(contributions.find((c) => c.id === where.id), data)),
      rows: contributions,
    },
    reputationRule: {
      findMany: jest.fn(async () => []),
      findUnique: jest.fn(async () => null),
    },
    rewardHold: {
      create: jest.fn(async ({ data }: any) => { holds.push(data); return data; }),
    },
    reputationFlag: {
      upsert: jest.fn(async ({ where, create }: any) => ({ ...create, id: `flag-${where.dedupeKey}` })),
    },
    outboxEvent: {
      create: jest.fn(async ({ data }: any) => { outbox.push(data); }),
    },
    intelReport: {
      findFirst: jest.fn(async () => null),
    },
    intelPointTransaction: {
      create: jest.fn(async ({ data }: any) => {
        if (transactions.some((t) => t.idempotencyKey === data.idempotencyKey)) throw new P2002();
        const row = { ...data, id: nextId('tx'), createdAt: new Date() };
        transactions.push(row);
        return row;
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        transactions.find(
          (t) =>
            (!where.contributionId || t.contributionId === where.contributionId) &&
            (!where.transactionType || t.transactionType === where.transactionType),
        ) ?? null),
      rows: transactions,
    },
    reputationAccount: {
      upsert: jest.fn(async ({ where }: any) => {
        if (!accounts.has(where.userId)) {
          accounts.set(where.userId, {
            userId: where.userId,
            availablePoints: 0,
            lifetimeEarned: 0,
            qualifyingReports: 0,
            validatedReports: 0,
            confirmedValidations: 0,
            acceptedCorrections: 0,
            currentStreak: 0,
            lastContributionAt: null,
            version: 0,
          });
        }
        return accounts.get(where.userId);
      }),
      update: jest.fn(async ({ where, data }: any) => applyIncrements(accounts.get(where.userId), data)),
      findUnique: jest.fn(async ({ where }: any) => accounts.get(where.userId) ?? null),
      updateMany: jest.fn(async ({ where, data }: any) => applyIncrements(accounts.get(where.userId), data)),
      get: (userId: string) => accounts.get(userId),
    },
    outbox,
  };
  return tx;
}

const EARN = {
  userId: 'u1',
  contributionType: 'REPORT_SUBMITTED' as const,
  sourceType: 'intel_report',
  sourceId: 'r1',
};

describe('audit — forged events and delivery races', () => {
  it('a forged contribution type is refused cleanly — nothing written', async () => {
    const tx = makeTx();
    await expect(
      recordContribution(tx, { ...EARN, contributionType: 'FORGED_BONUS' as never, idempotencyKey: 'k1' }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ statusCode: 400 }) });
    expect(tx.civicContribution.rows).toHaveLength(0);
    expect(tx.intelPointTransaction.rows).toHaveLength(0);
  });

  it('four concurrent same-key deliveries — one contribution, one award', async () => {
    const tx = makeTx();
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        recordContribution(tx, { ...EARN, idempotencyKey: 'race:r1' })),
    );
    expect(results.filter((r) => r.awarded)).toHaveLength(1);
    expect(tx.civicContribution.rows).toHaveLength(1);
    expect(tx.intelPointTransaction.rows).toHaveLength(1);
    expect(tx.reputationAccount.get('u1').availablePoints).toBe(5);
  });

  it('projected balance always equals the ledger sum — earn, reverse, adjust', async () => {
    const tx = makeTx();
    await recordContribution(tx, { ...EARN, idempotencyKey: 'k1' });
    await postTransaction(tx, {
      userId: 'u1', amount: 10, transactionType: 'BONUS',
      idempotencyKey: 'bonus:1', actorRef: 'admin-1',
    });
    const reversed = await reverseForSource(tx, {
      sourceType: 'intel_report', sourceId: 'r1', reason: 'source disproven',
    });
    expect(reversed).toBe(1);
    const sum = tx.intelPointTransaction.rows.reduce((s: number, t: any) => s + t.amount, 0);
    expect(tx.reputationAccount.get('u1').availablePoints).toBe(sum);
    expect(tx.reputationAccount.get('u1').lifetimeEarned).toBe(sum);
    expect(sum).toBe(10); // +5 earned, +10 bonus, -5 reversal
  });

  it('reversal links back to its EARNED entry and voids the row — traceable chain', async () => {
    const tx = makeTx();
    await recordContribution(tx, { ...EARN, idempotencyKey: 'k1' });
    await reverseForSource(tx, { sourceType: 'intel_report', sourceId: 'r1', reason: 'audit' });
    const earned = tx.intelPointTransaction.rows.find((t: any) => t.transactionType === 'EARNED');
    const reversal = tx.intelPointTransaction.rows.find((t: any) => t.transactionType === 'REVERSAL');
    expect(reversal.reversalOfId).toBe(earned.id);
    expect(reversal.amount).toBe(-earned.amount);
    expect(tx.civicContribution.rows[0].status).toBe('VOIDED');
    expect(tx.civicContribution.rows[0].awardedPoints).toBe(5); // original award preserved
  });

  it('reversal of an unknown source is a clean no-op — no phantom entries', async () => {
    const tx = makeTx();
    const reversed = await reverseForSource(tx, {
      sourceType: 'intel_report', sourceId: 'does-not-exist', reason: 'probe',
    });
    expect(reversed).toBe(0);
    expect(tx.intelPointTransaction.rows).toHaveLength(0);
  });
});

describe('audit — projection rebuild (reconcile)', () => {
  const prismaFor = (rows: number[], projected: number) => {
    const acc = { userId: 'u1', availablePoints: projected, lifetimeEarned: projected, version: 3 };
    const updates: any[] = [];
    return {
      acc,
      updates,
      prisma: {
        $transaction: jest.fn(async (fn: any) =>
          fn({
            intelPointTransaction: {
              aggregate: jest.fn(async () => ({ _sum: { amount: rows.reduce((a, b) => a + b, 0) } })),
            },
            reputationAccount: {
              // snapshot semantics — prisma rows aren't mutated by updateMany
              findUnique: jest.fn(async () => ({ ...acc })),
              updateMany: jest.fn(async ({ data }: any) => {
                applySet(acc, data);
                updates.push(data);
                return { count: 1 };
              }),
            },
          })),
      } as never,
    };
  };
  const applySet = (row: any, data: any) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'increment' in (v as any)) row[k] += (v as any).increment;
      else row[k] = v;
    }
  };

  it('a drifted projection is detected and repaired to the ledger sum', async () => {
    const { prisma, acc, updates } = prismaFor([5, 5, -5, 15], 999);
    const svc = new ReputationService(prisma);
    const res = await svc.reconcile('u1', true);
    expect(res.ledger).toBe(20);
    expect(res.drift).toBe(979);
    expect(res.repaired).toBe(true);
    expect(acc.availablePoints).toBe(20);
    expect(acc.lifetimeEarned).toBe(20);
    expect(updates).toHaveLength(1);
  });

  it('a consistent account is left untouched — repair is a no-op', async () => {
    const { prisma, updates } = prismaFor([5, 15], 20);
    const svc = new ReputationService(prisma);
    const res = await svc.reconcile('u1', true);
    expect(res.drift).toBe(0);
    expect(res.repaired).toBe(false);
    expect(updates).toHaveLength(0);
  });
});

describe('audit — admin correction input hardening', () => {
  const makeRewards = () => {
    const audits: any[] = [];
    const prisma: any = {
      user: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'u1' ? { id: 'u1' } : null)) },
      $transaction: jest.fn(async (fn: any) => {
        const tx = makeTx();
        tx.auditLog = { create: jest.fn(async ({ data }: any) => audits.push(data)) };
        return fn(tx);
      }),
      audits,
    };
    return { svc: new RewardsService(prisma as never), audits };
  };
  const ADMIN = { id: 'admin-1' } as never;

  it.each([
    { amount: 0 },
    { amount: 2.5 },
    { amount: 10, reason: '' },
    { amount: 10, reason: '   ' },
  ])('refuses malformed correction %j — no ledger entry, no audit', async (input: any) => {
    const { svc, audits } = makeRewards();
    await expect(
      svc.adminCorrection(ADMIN, { userId: 'u1', reason: 'fix', ...input }),
    ).rejects.toThrow();
    expect(audits).toHaveLength(0);
  });

  it('refuses corrections against non-existent users', async () => {
    const { svc } = makeRewards();
    await expect(
      svc.adminCorrection(ADMIN, { userId: 'ghost', amount: 5, reason: 'fix' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('a valid correction posts a signed entry carrying the actor', async () => {
    const { svc, audits } = makeRewards();
    await svc.adminCorrection(ADMIN, { userId: 'u1', amount: -20, reason: 'duplicate award cleanup' });
    expect(audits).toHaveLength(1);
    expect(audits[0].actorId).toBe('admin-1');
    expect(audits[0].action).toBe('reputation.admin_correction');
  });
});

describe('audit — engine badge awards cannot self-fire', () => {
  const makeBadges = () => {
    const badges = new Map<string, any>([
      ['active-1', { id: 'b1', key: 'active-1', active: true, allowMultiple: false, uniqueTitle: false, version: 1 }],
      ['dormant', { id: 'b2', key: 'dormant', active: false, allowMultiple: false, uniqueTitle: false, version: 1 }],
    ]);
    const awards: any[] = [];
    const prisma: any = {
      badge: { findUnique: jest.fn(async ({ where }: any) => badges.get(where.key) ?? null) },
      badgeAward: {
        count: jest.fn(async ({ where }: any) =>
          awards.filter((a) => a.userId === where.userId && a.badgeId === where.badgeId && a.status === 'ACTIVE').length),
      },
      $transaction: jest.fn(async (fn: any) => {
        const tx = {
          badge: prisma.badge,
          badgeAward: {
            count: prisma.badgeAward.count,
            updateMany: jest.fn(async () => ({ count: 0 })),
            create: jest.fn(async ({ data }: any) => {
              const row = { ...data, id: `award-${awards.length + 1}` };
              awards.push(row);
              return { ...row, badge: badges.get('active-1') };
            }),
          },
          reputationAccount: { update: jest.fn(async () => ({})) },
          outboxEvent: { create: jest.fn(async () => ({})) },
        };
        return fn(tx);
      }),
    };
    return { svc: new BadgesService(prisma as never), awards };
  };

  it('unknown and inactive badges return null — nothing written', async () => {
    const { svc, awards } = makeBadges();
    expect(await svc.awardSystem({ badgeKey: 'ghost', userId: 'u1', reason: 'r' })).toBeNull();
    expect(await svc.awardSystem({ badgeKey: 'dormant', userId: 'u1', reason: 'r' })).toBeNull();
    expect(awards).toHaveLength(0);
  });

  it('a non-repeatable engine badge cannot be issued twice', async () => {
    const { svc, awards } = makeBadges();
    const first = await svc.awardSystem({ badgeKey: 'active-1', userId: 'u1', reason: 'programme complete' });
    const second = await svc.awardSystem({ badgeKey: 'active-1', userId: 'u1', reason: 'replay' });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(awards).toHaveLength(1);
    expect(awards[0].issuedById).toBeNull(); // engine-issued, never admin-shaped
  });
});
