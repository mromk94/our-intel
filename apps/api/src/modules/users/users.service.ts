import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true, email: true, handle: true, role: true, status: true,
        locale: true, createdAt: true,
        profile: true,
        preferences: true,
      },
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async byHandle(handle: string) {
    const user = await this.prisma.user.findFirst({
      where: { handle: handle.replace(/^@/, ''), status: 'ACTIVE', deletedAt: null },
      select: {
        id: true, handle: true, createdAt: true,
        profile: {
          select: {
            displayName: true, bio: true, avatarUrl: true, isVerified: true,
            followerCount: true, followingCount: true, reportCount: true,
            homeLocality: { select: { name: true } },
          },
        },
      },
    });
    if (!user) throw new NotFoundException(`User '${handle}' not found`);
    return user;
  }

  async updateProfile(userId: string, dto: {
    displayName?: string; bio?: string; avatarUrl?: string; homeLocalityId?: string;
  }) {
    return this.prisma.userProfile.upsert({
      where: { userId },
      create: { userId, displayName: dto.displayName ?? 'User', ...dto },
      update: dto,
    });
  }
}
