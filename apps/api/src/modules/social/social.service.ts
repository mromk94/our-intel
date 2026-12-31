import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { GeoTargetType, NotificationFrequency } from '@prisma/client';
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
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'USER',
          aggregateId: followedId,
          eventType: 'social.follow.created',
          payload: { followerId, followedId },
        },
      });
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
  // geographic subscriptions (Prompt 09) — follow any geo level
  // ------------------------------------------------------------------

  /** Resolve targetType → which FK column holds the id + its delegate. */
  private geoTarget(targetType: GeoTargetType) {
    const map = {
      COUNTRY: { fk: 'countryId' as const, delegate: this.prisma.country },
      ADMIN_AREA: { fk: 'adminAreaId' as const, delegate: this.prisma.administrativeArea },
      LOCALITY: { fk: 'localityId' as const, delegate: this.prisma.locality },
      LANDMARK: { fk: 'landmarkId' as const, delegate: this.prisma.landmark },
    }[targetType];
    if (!map) throw new BadRequestException(`Unknown geo target type '${targetType}'`);
    return map;
  }

  async followGeo(userId: string, targetType: GeoTargetType, targetId: string) {
    const { fk, delegate } = this.geoTarget(targetType);
    const target = await (delegate as { findUnique(a: unknown): Promise<unknown> }).findUnique({
      where: { id: targetId }, select: { id: true },
    });
    if (!target) throw new NotFoundException('Geographic target not found');
    const where = { userId, targetType, [fk]: targetId };
    const existing = await this.prisma.geoFollow.findFirst({ where });
    if (existing) return existing;
    try {
      // NULLS NOT DISTINCT unique index enforces dedupe under races.
      return await this.prisma.geoFollow.create({ data: where });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        return (await this.prisma.geoFollow.findFirst({ where }))!;
      }
      throw e;
    }
  }

  async unfollowGeo(userId: string, targetType: GeoTargetType, targetId: string) {
    const { fk } = this.geoTarget(targetType);
    await this.prisma.geoFollow.deleteMany({
      where: { userId, targetType, [fk]: targetId },
    });
    return { following: false };
  }

  async myGeoFollows(userId: string) {
    const rows = await this.prisma.geoFollow.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, targetType: true, createdAt: true,
        categoryKeys: true, frequency: true,
        country: { select: { id: true, iso2: true, name: true } },
        adminArea: { select: { id: true, name: true } },
        locality: { select: { id: true, name: true } },
        landmark: { select: { id: true, name: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      since: r.createdAt,
      targetType: r.targetType,
      target: r.country ?? r.adminArea ?? r.locality ?? r.landmark,
      categoryKeys: r.categoryKeys,
      frequency: r.frequency,
    }));
  }

  /** Per-follow alert preferences — which categories, how often. */
  async updateGeoFollow(
    userId: string, targetType: GeoTargetType, targetId: string,
    dto: { categoryKeys?: string[]; frequency?: NotificationFrequency },
  ) {
    const { fk } = this.geoTarget(targetType);
    const follow = await this.prisma.geoFollow.findFirst({
      where: { userId, targetType, [fk]: targetId },
    });
    if (!follow) throw new NotFoundException('Not following this geographic target');
    if (dto.categoryKeys?.length) {
      const valid = await this.prisma.intelCategory.count({
        where: { key: { in: dto.categoryKeys }, isActive: true },
      });
      if (valid !== dto.categoryKeys.length) {
        throw new BadRequestException('Unknown category keys');
      }
    }
    return this.prisma.geoFollow.update({
      where: { id: follow.id },
      data: {
        ...(dto.categoryKeys ? { categoryKeys: dto.categoryKeys } : {}),
        ...(dto.frequency ? { frequency: dto.frequency } : {}),
      },
      select: { id: true, categoryKeys: true, frequency: true },
    });
  }

  // ------------------------------------------------------------------
  // topic subscriptions (Prompt 12) — follow categories/subcategories
  // ------------------------------------------------------------------

  async followTopic(
    userId: string, categoryId: string,
    dto: { subcategoryId?: string; frequency?: NotificationFrequency } = {},
  ) {
    const category = await this.prisma.intelCategory.findUnique({
      where: { id: categoryId }, select: { id: true, isActive: true },
    });
    if (!category?.isActive) throw new NotFoundException('Category not found');
    if (dto.subcategoryId) {
      const sub = await this.prisma.intelSubcategory.findFirst({
        where: { id: dto.subcategoryId, categoryId }, select: { id: true },
      });
      if (!sub) throw new NotFoundException('Subcategory not found in this category');
    }
    const where = { userId, categoryId, subcategoryId: dto.subcategoryId ?? null };
    const existing = await this.prisma.categoryFollow.findFirst({ where });
    if (existing) return existing;
    try {
      return await this.prisma.categoryFollow.create({
        data: { ...where, frequency: dto.frequency ?? 'INSTANT' },
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        return (await this.prisma.categoryFollow.findFirst({ where }))!;
      }
      throw e;
    }
  }

  async unfollowTopic(userId: string, categoryId: string, subcategoryId?: string) {
    await this.prisma.categoryFollow.deleteMany({
      where: { userId, categoryId, subcategoryId: subcategoryId ?? null },
    });
    return { following: false };
  }

  async myTopicFollows(userId: string) {
    const rows = await this.prisma.categoryFollow.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, frequency: true, createdAt: true,
        category: { select: { id: true, key: true, label: true } },
        subcategory: { select: { id: true, key: true, label: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id, since: r.createdAt, frequency: r.frequency,
      category: r.category, subcategory: r.subcategory,
    }));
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
