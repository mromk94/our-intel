/**
 * PROMPT 17 — performance audit harness (dev DB, real Prisma calls).
 * Measures the reputation hot paths and prints a timing table.
 * Usage: DATABASE_URL=... node scripts/reputation-perf-audit.mjs
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const time = async (label, fn, runs = 20) => {
  await fn(); // warm
  const t = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    await fn();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  const p50 = t[Math.floor(t.length * 0.5)].toFixed(2);
  const p95 = t[Math.floor(t.length * 0.95)].toFixed(2);
  console.log(`${label.padEnd(52)} p50 ${p50}ms  p95 ${p95}ms  (${runs} runs)`);
};

const main = async () => {
  const user = await prisma.user.findFirst({ where: { reputationAccount: { isNot: null } } });
  const txRow = await prisma.intelPointTransaction.findFirst();

  console.log(`\n== reputation perf audit — ${new Date().toISOString()} ==`);
  console.log(`dataset: ${await prisma.intelPointTransaction.count()} txns, ` +
    `${await prisma.civicContribution.count()} contributions, ` +
    `${await prisma.leaderboardEntry.count()} board entries, ` +
    `${await prisma.reputationAccount.count()} accounts\n`);

  await time('balance query (account by userId)', () =>
    prisma.reputationAccount.findUnique({ where: { userId: user.id } }));

  await time('ledger page (latest 25 txns for user)', () =>
    prisma.intelPointTransaction.findMany({
      where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 25,
    }));

  await time('leaderboard read (OVERALL/MONTHLY/GLOBAL snapshot)', () =>
    prisma.leaderboardEntry.findMany({
      where: { category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL' },
      orderBy: { rank: 'asc' }, take: 25,
    }));

  await time('badge collection load (awards + badge join)', () =>
    prisma.badgeAward.findMany({ where: { userId: user.id }, include: { badge: true } }));

  await time('contribution history (user ×30d window)', () =>
    prisma.civicContribution.findMany({
      where: { userId: user.id, createdAt: { gte: new Date(Date.now() - 30 * 864e5) } },
      orderBy: { createdAt: 'desc' }, take: 50,
    }));

  await time('campaign aggregation (groupBy points in window)', () =>
    prisma.civicContribution.groupBy({
      by: ['userId'],
      where: { status: 'EVALUATED', awardedPoints: { gt: 0 } },
      _sum: { awardedPoints: true }, _count: { _all: true },
      orderBy: { _sum: { awardedPoints: 'desc' } }, take: 50,
    }));

  await time('rank inputs (counts: qualifying/validated/validations)', async () => {
    await Promise.all([
      prisma.civicContribution.count({ where: { userId: user.id, contributionType: 'REPORT_SUBMITTED' } }),
      prisma.civicContribution.count({ where: { userId: user.id, contributionType: 'REPORT_VALIDATED' } }),
      prisma.civicContribution.count({ where: { userId: user.id, contributionType: 'VALIDATION_CONFIRMED' } }),
    ]);
  });

  await time('integrity flag scan (open flags by type)', () =>
    prisma.reputationFlag.groupBy({ by: ['flagType'], where: { status: 'OPEN' }, _count: { _all: true } }));

  // write-path throughput: 100 sequential ledger inserts + 40 parallel
  const seq = [];
  const t0 = performance.now();
  for (let i = 0; i < 100; i++) {
    const s = performance.now();
    await prisma.intelPointTransaction.create({
      data: {
        userId: user.id, amount: 1, transactionType: 'ADJUSTMENT',
        description: 'perf probe', idempotencyKey: `perf:seq:${Date.now()}:${i}`,
        ruleVersion: 'audit', actorRef: 'perf-audit',
      },
    });
    seq.push(performance.now() - s);
  }
  seq.sort((a, b) => a - b);
  console.log(`${'ledger insert p50/p95 (100 sequential)'.padEnd(52)} p50 ${seq[50].toFixed(2)}ms  p95 ${seq[95].toFixed(2)}ms  total ${(performance.now() - t0).toFixed(0)}ms`);

  const p0 = performance.now();
  await Promise.all(Array.from({ length: 40 }, (_, i) =>
    prisma.intelPointTransaction.create({
      data: {
        userId: user.id, amount: 1, transactionType: 'ADJUSTMENT',
        description: 'perf probe', idempotencyKey: `perf:par:${Date.now()}:${i}`,
        ruleVersion: 'audit', actorRef: 'perf-audit',
      },
    })));
  console.log(`${'40 concurrent ledger inserts'.padEnd(52)} total ${(performance.now() - p0).toFixed(0)}ms`);

  // concurrent validation-style reads
  const c0 = performance.now();
  await Promise.all(Array.from({ length: 30 }, () =>
    prisma.civicContribution.findMany({ where: { sourceType: 'intel_report', status: 'EVALUATED' }, take: 10 })));
  console.log(`${'30 concurrent contribution-scope reads'.padEnd(52)} total ${(performance.now() - c0).toFixed(0)}ms`);

  // cleanup probes — audit rows marked actorRef 'perf-audit' only
  const swept = await prisma.intelPointTransaction.deleteMany({
    where: { actorRef: 'perf-audit', description: 'perf probe' },
  });
  console.log(`\ncleanup: removed ${swept.count} probe transactions`);
  if (txRow) void txRow;
  await prisma.$disconnect();
};

main().catch((e) => { console.error(e); process.exit(1); });
