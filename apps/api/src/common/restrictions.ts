import { ForbiddenException } from '@nestjs/common';
import type { RestrictionKind } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Account-restriction enforcement — a moderator-applied RestrictionKind
 * (or ALL_WRITE) blocks the matching write. ALL_WRITE covers every kind.
 */
export async function assertNotRestricted(
  prisma: PrismaService,
  userId: string,
  kind: RestrictionKind,
) {
  const hit = await prisma.userRestriction.findFirst({
    where: {
      userId,
      kind: { in: [kind, 'ALL_WRITE'] },
      liftedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { kind: true, reason: true },
  });
  if (hit) {
    throw new ForbiddenException(
      `Account restricted (${hit.kind})${hit.reason ? `: ${hit.reason}` : ''}`,
    );
  }
}
