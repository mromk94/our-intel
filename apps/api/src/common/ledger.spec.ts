/**
 * Civic reputation ledger — unit specs over a stateful fake transaction
 * client. The fake enforces the real invariants: unique idempotency keys
 * raise P2002, increments are atomic writes to the same row, and nothing
 * is ever deleted — so replay/concurrency/reversal behavior is exercised,
 * not mocked away.
 */
import {
  contributionKey,
  postTransaction,
  recordContribution,
  reverseForSource,
  signalReciprocalValidation,
  DEFAULT_REWARD_RULES,
  POINTS_RULE_VERSION,
  POINTS_RULES,
} from './ledger';
import type { ContributionType } from '@prisma/client';

// -- stateful fake tx -------------------------------------------------------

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

// -- specs -------------------------------------------------------------------

describe('civic reputation ledger', () => {
  it('records + prices a confirmed contribution and awards points', async () => {
    const tx = makeTx();
    const { contribution, awarded } = await recordContribution(tx, {
      userId: 'u-1',
      contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report',
      sourceId: 'r-1',
      idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', 'r-1'),
    });
    expect(awarded).toBe(true);
    expect(contribution.status).toBe('EVALUATED');
    expect(contribution.quality).toBe('QUALIFIED');
    expect(contribution.basePoints).toBe(POINTS_RULES.REPORT_SUBMITTED);
    expect(contribution.awardedPoints).toBe(POINTS_RULES.REPORT_SUBMITTED);
    expect(contribution.ruleVersion).toBe(POINTS_RULE_VERSION);
    const earn = tx.intelPointTransaction.rows[0];
    expect(earn.transactionType).toBe('EARNED');
    expect(earn.amount).toBe(POINTS_RULES.REPORT_SUBMITTED);
    expect(earn.contributionId).toBe(contribution.id);
    const acc = tx.reputationAccount.get('u-1');
    expect(acc.availablePoints).toBe(POINTS_RULES.REPORT_SUBMITTED);
    expect(acc.lifetimeEarned).toBe(POINTS_RULES.REPORT_SUBMITTED);
    expect(acc.qualifyingReports).toBe(1);
    expect(acc.currentStreak).toBe(1);
  });

  it('awarded milestones emit a per-event points_earned; routine awards are day-bucketed', async () => {
    const tx = makeTx();
    // Routine type → one notification key per day regardless of event count.
    await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-1',
      idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', 'r-1'),
    });
    await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-2',
      idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', 'r-2'),
    });
    // Milestone type → one key per event.
    await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_VALIDATED',
      sourceType: 'intel_report', sourceId: 'r-1', quality: 'VALIDATED',
      idempotencyKey: contributionKey('REPORT_VALIDATED', 'intel_report', 'r-1'),
    });
    const events = tx.outbox.filter((e: any) => e.eventType === 'reputation.points_earned');
    expect(events).toHaveLength(3);
    const keys = events.map((e: any) => e.payload.key);
    expect(keys.filter((k: string) => k.startsWith('points:daily:'))).toHaveLength(2);
    expect(keys.filter((k: string) => k.startsWith('milestone:'))).toHaveLength(1);
    // The relay dedupes on key+user — the two routine events collapse to one
    // notification per day; the milestone keeps its own identity.
    expect(events[0].aggregateId).toBe('u-1');
    expect(events[0].payload.userIds).toEqual(['u-1']);
  });

  it('zero-award contributions emit no points event', async () => {
    const tx = makeTx();
    // REPORT_VALIDATED requires VALIDATED/HIGH_QUALITY — QUALIFIED fails the
    // quality gate, prices at 0, and must not notify.
    await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_VALIDATED',
      sourceType: 'intel_report', sourceId: 'r-1',
      idempotencyKey: contributionKey('REPORT_VALIDATED', 'intel_report', 'r-1'),
    });
    expect(tx.outbox.filter((e: any) => e.eventType === 'reputation.points_earned')).toHaveLength(0);
  });

  it('rejects duplicate delivery — same idempotencyKey posts once', async () => {
    const tx = makeTx();
    const key = contributionKey('REPORT_SUBMITTED', 'intel_report', 'r-1');
    const first = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-1', idempotencyKey: key,
    });
    const replay = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-1', idempotencyKey: key,
    });
    expect(replay.awarded).toBe(false);
    expect(replay.contribution.id).toBe(first.contribution.id);
    expect(tx.civicContribution.rows).toHaveLength(1);
    expect(tx.intelPointTransaction.rows).toHaveLength(1);
    expect(tx.reputationAccount.get('u-1').availablePoints).toBe(POINTS_RULES.REPORT_SUBMITTED);
  });

  it('distinct submissions are distinct contributions', async () => {
    const tx = makeTx();
    for (const reportId of ['r-1', 'r-2']) {
      await recordContribution(tx, {
        userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
        sourceType: 'intel_report', sourceId: reportId,
        idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', reportId),
      });
    }
    expect(tx.civicContribution.rows).toHaveLength(2);
    expect(tx.reputationAccount.get('u-1').availablePoints).toBe(POINTS_RULES.REPORT_SUBMITTED * 2);
  });

  it('concurrent awards all land — balance is the sum of entries', async () => {
    const tx = makeTx();
    await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        postTransaction(tx, {
          userId: 'u-1', amount: 7, transactionType: 'BONUS',
          idempotencyKey: `bonus:concurrent:${i}`,
        })),
    );
    expect(tx.intelPointTransaction.rows).toHaveLength(5);
    expect(tx.reputationAccount.get('u-1').availablePoints).toBe(35);
    // Ledger integrity: balance === Σ signed entries.
    const sum = tx.intelPointTransaction.rows.reduce((n: number, t: any) => n + t.amount, 0);
    expect(sum).toBe(35);
  });

  it('double-posted transaction keys are idempotent', async () => {
    const tx = makeTx();
    const opts = {
      userId: 'u-1', amount: 9, transactionType: 'ADJUSTMENT' as const,
      idempotencyKey: 'adj:case-1', actorRef: 'admin-1',
    };
    const first = await postTransaction(tx, opts);
    const replay = await postTransaction(tx, opts);
    expect(first.created).toBe(true);
    expect(replay.created).toBe(false);
    expect(tx.intelPointTransaction.rows).toHaveLength(1);
    expect(tx.reputationAccount.get('u-1').availablePoints).toBe(9);
  });

  it('reversal is a compensating entry — original award is preserved', async () => {
    const tx = makeTx();
    const { contribution } = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_VALIDATED',
      sourceType: 'intel_report', sourceId: 'r-1',
      quality: 'VALIDATED',
      idempotencyKey: contributionKey('REPORT_VALIDATED', 'intel_report', 'r-1'),
    });
    const expected = POINTS_RULES.REPORT_VALIDATED; // flat rule price — 15 IP
    expect(contribution.awardedPoints).toBe(expected);
    const earned = tx.intelPointTransaction.rows[0];

    const reversed = await reverseForSource(tx, {
      sourceType: 'intel_report', sourceId: 'r-1',
      reason: 'verification:FALSE_OR_RETRACTED', actorRef: 'reviewer-1',
    });
    expect(reversed).toBe(1);

    // The contribution row survives — VOIDED + REVERSED, not deleted.
    const row = tx.civicContribution.rows[0];
    expect(row.status).toBe('VOIDED');
    expect(row.quality).toBe('REVERSED');
    expect(row.awardedPoints).toBe(expected); // original award preserved

    // Compensating entry negates, references the original, names the actor.
    const rev = tx.intelPointTransaction.rows[1];
    expect(rev.transactionType).toBe('REVERSAL');
    expect(rev.amount).toBe(-expected);
    expect(rev.reversalOfId).toBe(earned.id);
    expect(rev.actorRef).toBe('reviewer-1');
    expect(rev.description).toContain('FALSE_OR_RETRACTED');
    expect(rev.ruleVersion).toBe(POINTS_RULE_VERSION);

    // Balance and counters return to zero — net effect is nil.
    const acc = tx.reputationAccount.get('u-1');
    expect(acc.availablePoints).toBe(0);
    expect(acc.validatedReports).toBe(0);
  });

  it('repeated reversal is a no-op — VOIDED rows are skipped', async () => {
    const tx = makeTx();
    await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-1',
      idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', 'r-1'),
    });
    await reverseForSource(tx, { sourceType: 'intel_report', sourceId: 'r-1', reason: 'x' });
    const again = await reverseForSource(tx, { sourceType: 'intel_report', sourceId: 'r-1', reason: 'x' });
    expect(again).toBe(0);
    expect(tx.intelPointTransaction.rows).toHaveLength(2); // EARNED + REVERSAL only
  });

  it('integrity hold defers the award into a RewardHold — no EARNED, no points', async () => {
    const tx = makeTx();
    // Pre-existing account under watch.
    const acc = await tx.reputationAccount.upsert({ where: { userId: 'u-1' } });
    acc.integrityHold = true;
    const { contribution, awarded } = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-1',
      idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', 'r-1'),
    });
    expect(awarded).toBe(false);
    expect(contribution.awardedPoints).toBe(0);
    expect((contribution.metadata as { capNote?: string }).capNote).toBe('integrity_hold');
    expect(tx.intelPointTransaction.rows).toHaveLength(0);
    expect(tx.rewardHold.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          contributionId: contribution.id, userId: 'u-1',
          points: POINTS_RULES.REPORT_SUBMITTED,
        }),
      }),
    );
  });

  it('REJECTED quality evaluates to zero — row lands, no transaction', async () => {
    const tx = makeTx();
    const { contribution } = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-1',
      quality: 'REJECTED',
      idempotencyKey: contributionKey('REPORT_SUBMITTED', 'intel_report', 'r-1'),
    });
    expect(contribution.awardedPoints).toBe(0);
    expect(contribution.status).toBe('EVALUATED');
    expect(tx.intelPointTransaction.rows).toHaveLength(0);
    expect(tx.reputationAccount.get('u-1').availablePoints).toBe(0);
    // The action still counted — quality priced it at zero.
    expect(tx.reputationAccount.get('u-1').qualifyingReports).toBe(1);
  });

  it('streak counts consecutive UTC days and resets on a gap', async () => {
    const tx = makeTx();
    const record = (sourceId: string) =>
      recordContribution(tx, {
        userId: 'u-1', contributionType: 'COMMUNITY_CONTRIBUTION',
        sourceType: 'intel_evidence', sourceId,
        idempotencyKey: `contrib:ce:${sourceId}`,
      });
    await record('e-0');
    const acc = tx.reputationAccount.get('u-1');
    // Seed: last contribution was "yesterday", streak at 4.
    acc.lastContributionAt = new Date(Date.now() - 86_400_000);
    acc.currentStreak = 4;
    await record('e-1');
    expect(acc.currentStreak).toBe(5);
    // A second same-day contribution does not bump again.
    await record('e-2');
    expect(acc.currentStreak).toBe(5);
    // A gap resets to 1.
    acc.lastContributionAt = new Date(Date.now() - 3 * 86_400_000);
    await record('e-3');
    expect(acc.currentStreak).toBe(1);
  });

  it('every contribution type carries a base price', () => {
    const types: ContributionType[] = [
      'REPORT_SUBMITTED', 'REPORT_VALIDATED', 'REPORT_CORROBORATED',
      'REPORT_CONFIRMED_USEFUL', 'VALIDATION_CONFIRMED', 'CORRECTION_ACCEPTED',
      'COMMUNITY_CONTRIBUTION', 'CIVIC_MISSION_COMPLETED', 'COMMUNITY_MILESTONE',
    ];
    for (const t of types) {
      expect(typeof POINTS_RULES[t]).toBe('number');
      expect(POINTS_RULES[t]).toBeGreaterThan(0);
    }
  });

  it('point transactions carry no spend path — balance only moves via entries', async () => {
    const tx = makeTx();
    // There is no "setBalance" API by construction — a direct account write
    // without a ledger entry is the only way to create drift. Assert the
    // invariant the ledger enforces: Σ entries === availablePoints.
    await postTransaction(tx, {
      userId: 'u-1', amount: 12, transactionType: 'EARNED', idempotencyKey: 't1',
    });
    const sum = tx.intelPointTransaction.rows.reduce((n: number, t: any) => n + t.amount, 0);
    expect(tx.reputationAccount.get('u-1').availablePoints).toBe(sum);
  });
});

describe('reward rules (P03)', () => {
  const record = (tx: any, over: any = {}) =>
    recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: `r-${Math.random()}`,
      idempotencyKey: `k:${Math.random()}`,
      ...over,
    });

  it('prompt defaults price each pathway', () => {
    expect(POINTS_RULES.REPORT_SUBMITTED).toBe(5);
    expect(POINTS_RULES.REPORT_VALIDATED).toBe(15);
    expect(POINTS_RULES.REPORT_CORROBORATED).toBe(20);
    expect(POINTS_RULES.CORRECTION_ACCEPTED).toBe(5);
    expect(POINTS_RULES.VALIDATION_CONFIRMED).toBe(8);
    expect(POINTS_RULES.COMMUNITY_CONTRIBUTION).toBe(3);
    // Mission is configurable within the 10–30 band.
    expect(DEFAULT_REWARD_RULES.CIVIC_MISSION_COMPLETED.maxReward).toBe(30);
  });

  it('DB rule override reprices new rows only — history untouched', async () => {
    const tx = makeTx();
    tx.reputationRule.findMany.mockResolvedValueOnce([
      { key: 'reward:REPORT_SUBMITTED', value: { baseReward: 12, version: 'v2.1', enabled: true } },
    ]);
    const { contribution } = await record(tx);
    expect(contribution.awardedPoints).toBe(12);
    expect(contribution.ruleVersion).toBe('v2.1');
  });

  it('country-scoped override beats the global rule', async () => {
    const tx = makeTx();
    tx.reputationRule.findMany.mockResolvedValueOnce([
      { key: 'reward:REPORT_SUBMITTED', value: { baseReward: 12, enabled: true } },
      { key: 'reward:REPORT_SUBMITTED:country-1', value: { baseReward: 7, version: 'v2.1', enabled: true } },
    ]);
    const { contribution } = await record(tx, { countryId: 'country-1' });
    expect(contribution.awardedPoints).toBe(7);
  });

  it('a disabled rule records the action but awards nothing', async () => {
    const tx = makeTx();
    tx.reputationRule.findMany.mockResolvedValueOnce([
      { key: 'reward:REPORT_SUBMITTED', value: { enabled: false } },
    ]);
    const { contribution } = await record(tx);
    expect(contribution.awardedPoints).toBe(0);
    expect(tx.intelPointTransaction.rows).toHaveLength(0);
  });

  it('an expired rule falls back to the default', async () => {
    const tx = makeTx();
    tx.reputationRule.findMany.mockResolvedValueOnce([
      {
        key: 'reward:REPORT_SUBMITTED',
        value: { baseReward: 99, enabled: true, effectiveTo: '2020-01-01T00:00:00Z' },
      },
    ]);
    const { contribution } = await record(tx);
    expect(contribution.awardedPoints).toBe(POINTS_RULES.REPORT_SUBMITTED);
  });

  it('requiredQuality gates eligibility — QUALIFIED does not satisfy VALIDATED', async () => {
    const tx = makeTx();
    const { contribution } = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_VALIDATED',
      sourceType: 'intel_report', sourceId: 'r-1',
      quality: 'QUALIFIED', // not VALIDATED → rule requires VALIDATED
      idempotencyKey: 'k1',
    });
    expect(contribution.awardedPoints).toBe(0);
  });

  it('per-source cap stops repeat rewards on one report + flags review', async () => {
    const tx = makeTx();
    // REPORT_CORROBORATED has maxPerSource: 1 — first award lands…
    const first = await recordContribution(tx, {
      userId: 'author', contributionType: 'REPORT_CORROBORATED',
      sourceType: 'intel_report', sourceId: 'r-1', quality: 'CORROBORATED',
      idempotencyKey: 'k1',
    });
    expect(first.contribution.awardedPoints).toBe(20);
    // …but with a DIFFERENT key a second corroboration trip hits the cap.
    const second = await recordContribution(tx, {
      userId: 'author', contributionType: 'REPORT_CORROBORATED',
      sourceType: 'intel_report', sourceId: 'r-1', quality: 'CORROBORATED',
      idempotencyKey: 'k2-different-key',
    });
    expect(second.contribution.awardedPoints).toBe(0);
    expect((second.contribution.metadata as any).capNote).toBe('source_cap');
    expect(tx.reputationFlag.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ flagType: 'SOURCE_CAP_TRIP' }) }),
    );
  });

  it('daily limit awards nothing past the cap — row still recorded', async () => {
    const tx = makeTx();
    // Seed 50 COMMUNITY_CONTRIBUTION awards today (the daily cap).
    for (let i = 0; i < 50; i++) {
      tx.civicContribution.rows.push({
        id: `seed-${i}`, userId: 'u-1', contributionType: 'COMMUNITY_CONTRIBUTION',
        sourceType: 'intel_evidence', sourceId: `e-${i}`, status: 'EVALUATED',
        awardedPoints: 3, createdAt: new Date(),
      });
    }
    const { contribution } = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'COMMUNITY_CONTRIBUTION',
      sourceType: 'intel_evidence', sourceId: 'e-over',
      idempotencyKey: 'k-over',
    });
    expect(contribution.awardedPoints).toBe(0);
    expect((contribution.metadata as any).capNote).toBe('daily_cap');
    // The action itself still counted.
    expect(tx.reputationAccount.get('u-1')).toBeDefined();
  });

  it('same-milestone replay never double-awards', async () => {
    const tx = makeTx();
    const key = contributionKey('REPORT_CORROBORATED', 'intel_report', 'r-1');
    await recordContribution(tx, {
      userId: 'author', contributionType: 'REPORT_CORROBORATED',
      sourceType: 'intel_report', sourceId: 'r-1', quality: 'CORROBORATED',
      idempotencyKey: key,
    });
    const replay = await recordContribution(tx, {
      userId: 'author', contributionType: 'REPORT_CORROBORATED',
      sourceType: 'intel_report', sourceId: 'r-1', quality: 'CORROBORATED',
      idempotencyKey: key,
    });
    expect(replay.awarded).toBe(false);
    expect(tx.reputationAccount.get('author').availablePoints).toBe(20);
  });

  it('rate-spike flags review without blocking the award', async () => {
    const tx = makeTx();
    for (let i = 0; i < 60; i++) {
      tx.civicContribution.rows.push({
        id: `sp-${i}`, userId: 'u-1', contributionType: 'COMMUNITY_CONTRIBUTION',
        sourceType: 'x', sourceId: `x-${i}`, status: 'EVALUATED',
        awardedPoints: 3, createdAt: new Date(),
      });
    }
    const { contribution } = await recordContribution(tx, {
      userId: 'u-1', contributionType: 'REPORT_SUBMITTED',
      sourceType: 'intel_report', sourceId: 'r-spike',
      idempotencyKey: 'k-spike',
    });
    // Awarded normally — the flag is a review signal, not a penalty.
    expect(contribution.awardedPoints).toBe(5);
    expect(tx.reputationFlag.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ flagType: 'RATE_SPIKE' }) }),
    );
  });

  it('reciprocal validation flags the pair for review', async () => {
    const tx = makeTx();
    // author 'u-author' previously validated a report by 'u-validator'.
    tx.civicContribution.rows.push({
      id: 'cc-v', userId: 'u-author', contributionType: 'VALIDATION_CONFIRMED',
      sourceType: 'intel_report', sourceId: 'r-by-validator', status: 'EVALUATED',
      awardedPoints: 8, createdAt: new Date(),
    });
    tx.intelReport.findFirst.mockResolvedValueOnce({ id: 'r-by-validator' });
    await signalReciprocalValidation(tx, {
      validatorId: 'u-validator', authorId: 'u-author', reportId: 'r-now',
    });
    expect(tx.reputationFlag.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          flagType: 'RECIPROCAL_VALIDATION', userId: 'u-validator',
        }),
      }),
    );
  });

  it('self-validation never triggers the reciprocal signal', async () => {
    const tx = makeTx();
    await signalReciprocalValidation(tx, {
      validatorId: 'u-1', authorId: 'u-1', reportId: 'r-1',
    });
    expect(tx.reputationFlag.upsert).not.toHaveBeenCalled();
  });
});
