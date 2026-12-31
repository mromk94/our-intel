import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, ResidencyLevel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

/** Fields a public profile is allowed to show — nothing sensitive. */
const PUBLIC_PROFILE_SELECT = {
  id: true, handle: true, createdAt: true,
  profile: {
    select: {
      displayName: true, bio: true, avatarUrl: true, isVerified: true,
      followerCount: true, followingCount: true, reportCount: true,
      homeLocality: { select: { name: true } },
      country: { select: { iso2: true, name: true } },
      residencyLevel: true,
    },
  },
} as const;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true, email: true, handle: true, role: true, status: true,
        locale: true, createdAt: true,
        emailVerifiedAt: true, phoneVerifiedAt: true, phone: true,
        profile: { include: { country: { select: { iso2: true, name: true } }, homeLocality: { select: { name: true } } } },
        preferences: true,
      },
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private visibilityOf(privacy: unknown): string {
    const v = (privacy as Record<string, unknown> | null)?.['profileVisibility'];
    return typeof v === 'string' ? v : 'public';
  }

  /**
   * Public profile — honors profileVisibility ('public' | 'members' |
   * 'private') and blocks (a blocker/blocked pair never sees each other).
   */
  async byHandle(handle: string, viewer?: { id: string } | null) {
    const user = await this.prisma.user.findFirst({
      where: { handle: handle.replace(/^@/, ''), status: 'ACTIVE', deletedAt: null },
      select: { ...PUBLIC_PROFILE_SELECT, preferences: { select: { privacy: true } } },
    });
    if (!user) throw new NotFoundException(`User '${handle}' not found`);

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

    const publicUser = { ...user } as Record<string, unknown>;
    delete publicUser.preferences;
    return publicUser;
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
}
