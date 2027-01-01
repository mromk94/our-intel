import { ForbiddenException } from '@nestjs/common';
import type { RestrictionKind } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/** Geo of the write being attempted — matched against community scopes. */
export interface WriteGeo {
  countryId?: string | null;
  adminAreaId?: string | null;
  localityId?: string | null;
}

/**
 * Account-restriction enforcement — a moderator-applied RestrictionKind
 * (or ALL_WRITE) blocks the matching write. ALL_WRITE covers every kind.
 *
 * When `geo` is supplied, active CommunityRestriction rows (the sheriff's
 * jurisdiction-scoped tool) are also checked — they fire ONLY when the
 * write lands inside the restricted community's node:
 *   COUNTRY     → same country
 *   ADMIN_AREA  → the write's area sits inside the restricted subtree
 *   LOCALITY    → same locality
 * Activity elsewhere is never touched; expired and revoked rows are inert.
 */
export async function assertNotRestricted(
  prisma: PrismaService,
  userId: string,
  kind: RestrictionKind,
  geo?: WriteGeo,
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
  if (geo?.countryId) await assertNotCommunityRestricted(prisma, userId, kind, geo);
}

/** Community-restriction enforcement — see assertNotRestricted's coverage rules. */
async function assertNotCommunityRestricted(
  prisma: PrismaService,
  userId: string,
  kind: RestrictionKind,
  geo: WriteGeo,
) {
  const now = new Date();
  const rows = await prisma.communityRestriction.findMany({
    where: {
      userId,
      countryId: geo.countryId!,
      kind: { in: [kind, 'ALL_WRITE'] },
      revokedAt: null,
      startsAt: { lte: now },
      expiresAt: { gt: now },
    },
    select: { level: true, adminAreaId: true, localityId: true, kind: true, reason: true },
  });
  if (!rows.length) return;

  // ADMIN_AREA rows cover their whole subtree — resolve the write's
  // ancestor chain once, then match.
  const ancestors = geo.adminAreaId ? await ancestorAreaIds(prisma, geo.adminAreaId) : new Set<string>();
  const hit = rows.find(
    (r) =>
      r.level === 'COUNTRY' ||
      (r.level === 'LOCALITY' && r.localityId != null && r.localityId === geo.localityId) ||
      (r.level === 'ADMIN_AREA' && r.adminAreaId != null && ancestors.has(r.adminAreaId)),
  );
  if (hit) {
    throw new ForbiddenException(
      `Community restriction in effect (${hit.kind})${hit.reason ? `: ${hit.reason}` : ''}`,
    );
  }
}

/** Inclusive ancestor walk — mirrors JurisdictionService.ancestorAreaIds. */
async function ancestorAreaIds(
  prisma: PrismaService,
  areaId: string,
): Promise<Set<string>> {
  const seen = new Set<string>([areaId]);
  let cur = areaId;
  for (let depth = 0; depth < 20; depth++) {
    const a = await prisma.administrativeArea.findUnique({
      where: { id: cur },
      select: { parentId: true },
    });
    if (!a?.parentId || seen.has(a.parentId)) break;
    seen.add(a.parentId);
    cur = a.parentId;
  }
  return seen;
}
