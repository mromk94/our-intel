import { Injectable, NotFoundException } from '@nestjs/common';
import type { UserStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  async users(q: CursorQueryDto) {
    const page = await paginateById(this.prisma.user, q, {
      include: { profile: { select: { displayName: true, avatarUrl: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** Status change + audit log atomically. */
  async setUserStatus(actorId: string, userId: string, status: UserStatus) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id: userId }, data: { status } });
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'admin.user_status_changed',
          targetType: 'USER',
          targetId: userId,
          metadata: { from: user.status, to: status },
        },
      });
      return updated;
    });
  }

  async auditLogs(q: CursorQueryDto) {
    const page = await paginateById(this.prisma.auditLog, q, {
      include: { actor: { select: { handle: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }
}
