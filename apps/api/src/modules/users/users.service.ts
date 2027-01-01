import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, ResidencyLevel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { CivicIdentityService } from '../reputation/identity.service';

/** Fields a public profile is allowed to show — nothing sensitive. */
const PUBLIC_PROFILE_SELECT = {
  id: true, handle: true, createdAt: true,
  profile: {
    select: {
      displayName: true, bio: true, avatarUrl: true, isVerified: true,
      followerCount: true, followingCount: true, reportCount: true,
      homeLocality: { select: { name: true } },
      country: { select: { iso2: true, name: true } },
      residencyLevel: true, residencyVerified: true,
    },
  },
  // Live count of publicly visible reports — the denormalized
  // user_profiles.report_count is never maintained, so never trust it.
  _count: {
    select: {
      reports: {
        where: {
          anonymousDisplay: false,
          lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
          visibility: 'PUBLIC',
          deletedAt: null,
        },
      },
    },
  },
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: CivicIdentityService,
  ) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true, email: true, handle: true, role: true, status: true,
        locale: true, createdAt: true,
        emailVerifiedAt: true, phoneVerifiedAt: true, phone: true,
        profile: { include: { country: { select: { iso2: true, name: true } }, homeLocality: { select: { name: true } } } },
        preferences: true,
        _count: {
          select: {
            reports: {
              where: {
                anonymousDisplay: false,
                lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
                visibility: 'PUBLIC',
                deletedAt: null,
              },
            },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    if (user.profile) user.profile.reportCount = user._count.reports;
    delete (user as { _count?: unknown })._count;
    return user;
  }

  private visibilityOf(privacy: unknown): string {
    const v = (privacy as Record<string, unknown> | null)?.['profileVisibility'];
    return typeof v === 'string' ? v : 'public';
  }

  /** Card-level fields for a user's public reports on their profile. */
  private static readonly PUBLIC_REPORT_SELECT = {
    id: true, publicRef: true, reportType: true, title: true, description: true,
    verificationStatus: true, incidentStatus: true, lifecycle: true,
    eventAt: true, publishedAt: true, createdAt: true, anonymousDisplay: true,
    category: { select: { key: true, label: true } },
    country: { select: { iso2: true, name: true } },
    adminArea: { select: { name: true } },
    locality: { select: { name: true } },
    media: {
      where: { processingStatus: 'READY' },
      orderBy: { position: 'asc' },
      take: 1,
      select: { kind: true },
    },
    _count: { select: { confirmations: true, comments: true, updates: true } },
  } satisfies Prisma.IntelReportSelect;

  /**
   * Resolve a public-profile user by handle, falling back to a UUID when the
   * param looks like one — notification targets link `/u/:id`.
   */
  private async resolvePublicUser(handle: string) {
    const clean = handle.replace(/^@/, '');
    const select = { ...PUBLIC_PROFILE_SELECT, preferences: { select: { privacy: true } } } as const;
    let user = await this.prisma.user.findFirst({
      where: { handle: clean, status: 'ACTIVE', deletedAt: null },
      select,
    });
    if (!user && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
      user = await this.prisma.user.findFirst({
        where: { id: clean, status: 'ACTIVE', deletedAt: null },
        select,
      });
    }
    return user;
  }

  /** Enforce profileVisibility + blocks for any public surface on a user. */
  private async assertViewable(
    user: { id: string; preferences: { privacy: unknown } | null },
    viewer: { id: string } | null | undefined,
    handle: string,
  ) {
    const visibility = this.visibilityOf(user.preferences?.privacy);
    if (visibility === 'private') {
      throw new ForbiddenException('This profile is private');
    }
    if (visibility === 'members' && !viewer) {
      throw new ForbiddenException('Sign in to view this profile');
    }

    if (viewer) {
      const edge = await this.prisma.userBlock.findFirst({
        where: {
          OR: [
            { blockerId: viewer.id, blockedId: user.id },
            { blockerId: user.id, blockedId: viewer.id },
          ],
        },
        select: { id: true },
      });
      if (edge) throw new NotFoundException(`User '${handle}' not found`);
    }
  }

  /**
   * Public profile — honors profileVisibility ('public' | 'members' |
   * 'private') and blocks (a blocker/blocked pair never sees each other).
   */
  async byHandle(handle: string, viewer?: { id: string } | null) {
    const user = await this.resolvePublicUser(handle);
    if (!user) throw new NotFoundException(`User '${handle}' not found`);
    await this.assertViewable(user, viewer, handle);

    const publicUser = { ...user } as Record<string, unknown>;
    delete publicUser.preferences;
    (publicUser.profile as Record<string, unknown> | null ?? {}).reportCount =
      (user as { _count?: { reports?: number } })._count?.reports ?? 0;
    delete publicUser._count;
    return publicUser;
  }

  /**
   * The Civic Identity section of a public profile — same viewability
   * rules as the profile itself (visibility + blocks), then the identity
   * DTO honors the member's own display prefs.
   */
  async civicByHandle(handle: string, viewer?: { id: string } | null) {
    const user = await this.resolvePublicUser(handle);
    if (!user) throw new NotFoundException(`User '${handle}' not found`);
    await this.assertViewable(user, viewer, handle);
    return this.identity.present(user.id);
  }

  /** A user's published public reports — the "posts" list on their profile. */
  async reportsByHandle(handle: string, q: CursorQueryDto, viewer?: { id: string } | null) {
    const user = await this.resolvePublicUser(handle);
    if (!user) throw new NotFoundException(`User '${handle}' not found`);
    await this.assertViewable(user, viewer, handle);

    const page = await paginateById(this.prisma.intelReport, q, {
      where: {
        authorId: user.id,
        // Anonymous reports must never be publicly attributed to their author.
        anonymousDisplay: false,
        lifecycle: { in: ['PUBLISHED', 'UPDATED', 'CORRECTED'] },
        visibility: 'PUBLIC',
        deletedAt: null,
      },
      select: UsersService.PUBLIC_REPORT_SELECT,
    });
    return { items: page.items, nextCursor: page.nextCursor };
  }

  /**
   * User search by handle/display name — excludes private profiles and
   * anyone in a block relationship with the viewer.
   */
  async search(q: string, cursor: CursorQueryDto, viewer?: { id: string } | null) {
    const [blockedRows, privateRows] = await Promise.all([
      viewer
        ? this.prisma.userBlock.findMany({
            where: { OR: [{ blockerId: viewer.id }, { blockedId: viewer.id }] },
            select: { blockerId: true, blockedId: true },
          })
        : Promise.resolve([]),
      this.prisma.userPreferences.findMany({
        where: { privacy: { path: ['profileVisibility'], equals: 'private' } },
        select: { userId: true },
      }),
    ]);
    const blockedIds = blockedRows.map((b) =>
      b.blockerId === viewer!.id ? b.blockedId : b.blockerId,
    );
    const hiddenIds = [...blockedIds, ...privateRows.map((p) => p.userId)];

    const page = await paginateById(this.prisma.user, cursor, {
      where: {
        status: 'ACTIVE', deletedAt: null,
        ...(hiddenIds.length ? { id: { notIn: hiddenIds } } : {}),
        OR: [
          { handle: { contains: q, mode: 'insensitive' } },
          { profile: { displayName: { contains: q, mode: 'insensitive' } } },
        ],
      },
      select: PUBLIC_PROFILE_SELECT,
    });
    for (const item of page.items) {
      const u = item as Record<string, unknown>;
      (u.profile as Record<string, unknown> | null ?? {}).reportCount =
        (u._count as { reports?: number } | undefined)?.reports ?? 0;
      delete u._count;
    }
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async updateProfile(userId: string, dto: {
    displayName?: string; bio?: string; avatarUrl?: string;
    homeLocalityId?: string; countryId?: string; residencyLevel?: ResidencyLevel;
  }) {
    const existing = await this.prisma.userProfile.findUnique({ where: { userId } });
    const profile = await this.prisma.userProfile.upsert({
      where: { userId },
      create: { userId, displayName: dto.displayName ?? 'User', ...dto },
      update: {
        ...dto,
        // Changing declared country/residency invalidates prior verification.
        ...((dto.countryId !== undefined && dto.countryId !== existing?.countryId) ||
            (dto.residencyLevel !== undefined && dto.residencyLevel !== existing?.residencyLevel)
          ? { residencyVerified: false }
          : {}),
      },
    });
    return profile;
  }

  /**
   * Data-portability export — every personal datum we hold on the user,
   * in one JSON document. Covers NDPA/GDPR access+portability rights;
   * password hashes and token hashes are never exported.
   */
  async exportData(userId: string) {
    const [user, sessions, devices, reports, comments, reactions, follows,
      followers, geoFollows, categoryFollows, confirmations, evidence,
      notifications, appeals] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          id: true, email: true, handle: true, phone: true, role: true,
          status: true, locale: true,
          emailVerifiedAt: true, phoneVerifiedAt: true,
          createdAt: true, updatedAt: true,
          profile: true, preferences: true,
        },
      }),
      this.prisma.userSession.findMany({
        where: { userId, revokedAt: null },
        select: { id: true, ip: true, userAgent: true, deviceLabel: true, createdAt: true, lastUsedAt: true, expiresAt: true },
      }),
      this.prisma.userDevice.findMany({ where: { userId } }),
      this.prisma.intelReport.findMany({
        where: { authorId: userId },
        select: {
          publicRef: true, reportType: true, title: true, description: true,
          verificationStatus: true, incidentStatus: true, lifecycle: true,
          anonymousDisplay: true, addressText: true, publishedAt: true, createdAt: true,
        },
      }),
      this.prisma.comment.findMany({ where: { authorId: userId }, select: { reportId: true, body: true, createdAt: true } }),
      this.prisma.reaction.findMany({ where: { userId }, select: { targetType: true, targetId: true, kind: true, createdAt: true } }),
      this.prisma.userFollow.findMany({ where: { followerId: userId }, select: { followedId: true, createdAt: true } }),
      this.prisma.userFollow.findMany({ where: { followedId: userId }, select: { followerId: true, createdAt: true } }),
      this.prisma.geoFollow.findMany({ where: { userId } }),
      this.prisma.categoryFollow.findMany({ where: { userId } }),
      this.prisma.intelConfirmation.findMany({ where: { userId }, select: { reportId: true, type: true, weight: true, note: true, createdAt: true } }),
      this.prisma.intelEvidence.findMany({ where: { submitterId: userId }, select: { reportId: true, kind: true, url: true, sha256: true, status: true, note: true, createdAt: true } }),
      this.prisma.notification.findMany({ where: { userId }, select: { kind: true, title: true, body: true, readAt: true, createdAt: true }, take: 500, orderBy: { createdAt: 'desc' } }),
      this.prisma.appeal.findMany({ where: { userId }, select: { id: true, status: true, body: true, createdAt: true, decidedAt: true } }),
    ]);
    return {
      generatedAt: new Date().toISOString(),
      format: 'our-intel-export/v1',
      user, sessions, devices, reports, comments, reactions,
      following: follows, followers, geoFollows, categoryFollows,
      confirmations, evidence, notifications, appeals,
    };
  }

  /**
   * Self-service account deletion — soft delete + identity tombstoning.
   * The user row is anonymized (unique email/handle freed, PII nulled),
   * all sessions are revoked and devices dropped. Published intel stays
   * for the community record — authors retract reports before deleting
   * if they want them gone (documented in the privacy policy).
   */
  async deleteAccount(userId: string) {
    const tombstone = `deleted_${userId.slice(0, 8)}`;
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          status: 'DELETED', deletedAt: new Date(),
          email: `${tombstone}@deleted.local`, handle: tombstone,
          phone: null, passwordHash: 'deleted',
        },
      }),
      this.prisma.userProfile.updateMany({
        where: { userId },
        data: { displayName: 'Deleted user', bio: null, avatarUrl: null, homeLocalityId: null },
      }),
      this.prisma.userSession.updateMany({ where: { userId }, data: { revokedAt: new Date() } }),
      this.prisma.userDevice.deleteMany({ where: { userId } }),
    ]);
    return { deleted: true };
  }

  /** Privacy/preference patch — merges into user_preferences.privacy JSON. */
  async updatePrivacy(userId: string, patch: Record<string, unknown>) {
    const prefs = await this.prisma.userPreferences.upsert({
      where: { userId },
      create: { userId, privacy: patch as Prisma.InputJsonValue },
      update: {},
    });
    const merged = { ...(prefs.privacy as Record<string, unknown>), ...patch };
    return this.prisma.userPreferences.update({
      where: { userId },
      data: { privacy: merged as Prisma.InputJsonValue },
    });
  }

  /**
   * Interface/feed/media/shortcut personalization (Prompt 13). Free-form JSON
   * merged at the top level — the shape is owned by the clients; the server
   * only caps the document size to keep prefs rows small.
   */
  async updatePersonalization(userId: string, patch: Record<string, unknown>) {
    const bytes = JSON.stringify(patch).length;
    if (bytes > 16_000) {
      throw new BadRequestException('Personalization payload too large');
    }
    const prefs = await this.prisma.userPreferences.upsert({
      where: { userId },
      create: { userId, personalization: patch as Prisma.InputJsonValue },
      update: {},
    });
    const merged = { ...(prefs.personalization as Record<string, unknown>), ...patch };
    return this.prisma.userPreferences.update({
      where: { userId },
      data: { personalization: merged as Prisma.InputJsonValue },
    });
  }
}
