import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

const PUBLIC_MINI_PROFILE = {
  id: true, handle: true,
  profile: {
    select: {
      displayName: true, avatarUrl: true, isVerified: true,
      followerCount: true,
      country: { select: { iso2: true, name: true } },
    },
  },
} as const;

@Injectable()
export class SocialService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertUser(id: string) {
    const target = await this.prisma.user.findFirst({
      where: { id, status: 'ACTIVE', deletedAt: null },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('User not found');
  }

  /** Unique constraint prevents duplicate edges; counters stay in sync in-tx. */
  async follow(followerId: string, followedId: string) {
    if (followerId === followedId) throw new BadRequestException('Cannot follow yourself');
    await this.assertUser(followedId);
    const blocked = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: followerId, blockedId: followedId },
          { blockerId: followedId, blockedId: followerId },
        ],
      },
      select: { id: true },
    });
    if (blocked) throw new BadRequestException('Cannot follow this user');
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.userFollow.findUnique({
        where: { followerId_followedId: { followerId, followedId } },
      });
      if (existing) return existing;
      const follow = await tx.userFollow.create({ data: { followerId, followedId } });
      await tx.userProfile.updateMany({
        where: { userId: followedId },
        data: { followerCount: { increment: 1 } },
      });
      await tx.userProfile.updateMany({
        where: { userId: followerId },
        data: { followingCount: { increment: 1 } },
      });
      return follow;
    });
  }

  async unfollow(followerId: string, followedId: string) {
    return this.prisma.$transaction(async (tx) => {
      const removed = await tx.userFollow.deleteMany({ where: { followerId, followedId } });
      if (removed.count > 0) {
        await tx.userProfile.updateMany({
          where: { userId: followedId },
          data: { followerCount: { decrement: 1 } },
        });
        await tx.userProfile.updateMany({
          where: { userId: followerId },
          data: { followingCount: { decrement: 1 } },
        });
      }
      return { following: false };
    });
  }

  async block(blockerId: string, blockedId: string) {
    if (blockerId === blockedId) throw new BadRequestException('Cannot block yourself');
    await this.assertUser(blockedId);
    return this.prisma.$transaction(async (tx) => {
      const block = await tx.userBlock.upsert({
        where: { blockerId_blockedId: { blockerId, blockedId } },
        create: { blockerId, blockedId },
        update: {},
      });
      // Blocking severs follow edges in both directions (and fixes counters).
      const out = await tx.userFollow.deleteMany({
        where: { followerId: blockerId, followedId: blockedId },
      });
      if (out.count > 0) {
        await tx.userProfile.updateMany({
          where: { userId: blockerId }, data: { followingCount: { decrement: out.count } },
        });
        await tx.userProfile.updateMany({
          where: { userId: blockedId }, data: { followerCount: { decrement: out.count } },
        });
      }
      const inbound = await tx.userFollow.deleteMany({
        where: { followerId: blockedId, followedId: blockerId },
      });
      if (inbound.count > 0) {
        await tx.userProfile.updateMany({
          where: { userId: blockedId }, data: { followingCount: { decrement: inbound.count } },
        });
        await tx.userProfile.updateMany({
          where: { userId: blockerId }, data: { followerCount: { decrement: inbound.count } },
        });
      }
      return block;
    });
  }

  async unblock(blockerId: string, blockedId: string) {
    await this.prisma.userBlock.deleteMany({ where: { blockerId, blockedId } });
    return { blocked: false };
  }

  mute(muterId: string, mutedId: string) {
    return this.prisma.userMute.upsert({
      where: { muterId_mutedId: { muterId, mutedId } },
      create: { muterId, mutedId },
      update: {},
    });
  }

  async unmute(muterId: string, mutedId: string) {
    await this.prisma.userMute.deleteMany({ where: { muterId, mutedId } });
    return { muted: false };
  }

  async followArea(userId: string, adminAreaId: string) {
    const area = await this.prisma.administrativeArea.findUnique({
      where: { id: adminAreaId },
      select: { id: true },
    });
    if (!area) throw new NotFoundException('Administrative area not found');
    return this.prisma.areaFollow.upsert({
      where: { userId_adminAreaId: { userId, adminAreaId } },
      create: { userId, adminAreaId },
      update: {},
    });
  }

  async unfollowArea(userId: string, adminAreaId: string) {
    await this.prisma.areaFollow.deleteMany({ where: { userId, adminAreaId } });
    return { following: false };
  }

  // ------------------------------------------------------------------
  // lists
  // ------------------------------------------------------------------

  async followers(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.userFollow, q, {
      where: { followedId: userId },
      select: { createdAt: true, follower: { select: PUBLIC_MINI_PROFILE } },
    });
    return {
      items: (page.items as unknown as Array<{ createdAt: Date; follower: unknown }>).map((f) => ({
        since: f.createdAt, user: f.follower,
      })),
      meta: { nextCursor: page.nextCursor },
    };
  }

  async following(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.userFollow, q, {
      where: { followerId: userId },
      select: { createdAt: true, followed: { select: PUBLIC_MINI_PROFILE } },
    });
    return {
      items: (page.items as unknown as Array<{ createdAt: Date; followed: unknown }>).map((f) => ({
        since: f.createdAt, user: f.followed,
      })),
      meta: { nextCursor: page.nextCursor },
    };
  }

  async blocked(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.userBlock, q, {
      where: { blockerId: userId },
      select: { createdAt: true, blocked: { select: PUBLIC_MINI_PROFILE } },
    });
    return {
      items: (page.items as unknown as Array<{ createdAt: Date; blocked: unknown }>).map((b) => ({
        since: b.createdAt, user: b.blocked,
      })),
      meta: { nextCursor: page.nextCursor },
    };
  }

  async muted(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.userMute, q, {
      where: { muterId: userId },
      select: { createdAt: true, muted: { select: PUBLIC_MINI_PROFILE } },
    });
    return {
      items: (page.items as unknown as Array<{ createdAt: Date; muted: unknown }>).map((m) => ({
        since: m.createdAt, user: m.muted,
      })),
      meta: { nextCursor: page.nextCursor },
    };
  }

  /** Edge state between viewer and another user — for profile UIs. */
  async relationship(viewerId: string, userId: string) {
    const [followEdge, blockEdge, muteEdge, followedBy] = await Promise.all([
      this.prisma.userFollow.findUnique({
        where: { followerId_followedId: { followerId: viewerId, followedId: userId } },
      }),
      this.prisma.userBlock.findUnique({
        where: { blockerId_blockedId: { blockerId: viewerId, blockedId: userId } },
      }),
      this.prisma.userMute.findUnique({
        where: { muterId_mutedId: { muterId: viewerId, mutedId: userId } },
      }),
      this.prisma.userFollow.findUnique({
        where: { followerId_followedId: { followerId: userId, followedId: viewerId } },
      }),
    ]);
    return {
      following: !!followEdge,
      followedBy: !!followedBy,
      blocked: !!blockEdge,
      muted: !!muteEdge,
    };
  }
}
