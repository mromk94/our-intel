import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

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

  async follow(followerId: string, followedId: string) {
    if (followerId === followedId) throw new BadRequestException('Cannot follow yourself');
    await this.assertUser(followedId);
    return this.prisma.userFollow.upsert({
      where: { followerId_followedId: { followerId, followedId } },
      create: { followerId, followedId },
      update: {},
    });
  }

  async unfollow(followerId: string, followedId: string) {
    await this.prisma.userFollow.deleteMany({ where: { followerId, followedId } });
    return { following: false };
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
      // Blocking severs follow edges in both directions.
      await tx.userFollow.deleteMany({
        where: {
          OR: [
            { followerId: blockerId, followedId: blockedId },
            { followerId: blockedId, followedId: blockerId },
          ],
        },
      });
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
}
