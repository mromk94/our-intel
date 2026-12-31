import type { Prisma, PrismaClient, ReputationEventKind } from '@prisma/client';

type Client = Pick<PrismaClient, 'reputationEvent'>;

/**
 * Append a reputation ledger event. Raw signal only — categories feed a
 * future scoring engine; nothing here becomes a public popularity number.
 * Works inside or outside a transaction.
 */
export async function recordReputation(
  tx: Client | Prisma.TransactionClient,
  opts: {
    userId: string;
    kind: ReputationEventKind;
    subjectType: string;
    subjectId?: string | null;
    weight?: number;
    note?: string | null;
  },
) {
  await tx.reputationEvent.create({
    data: {
      userId: opts.userId,
      kind: opts.kind,
      subjectType: opts.subjectType,
      subjectId: opts.subjectId ?? null,
      weight: opts.weight ?? 0,
      note: opts.note ?? null,
    },
  });
}
