import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';
import { parsePrefs, validatePrefs, type NotificationPrefs } from './prefs';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.notification, q, {
      where: { userId },
    });
    const unreadCount = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor, unreadCount } };
  }

  async markRead(userId: string, id: string) {
    const result = await this.prisma.notification.updateMany({
      where: { id, userId },
      data: { readAt: new Date() },
    });
    if (result.count === 0) throw new NotFoundException('Notification not found');
    return { read: true };
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { marked: result.count };
  }

  // ---- preferences -------------------------------------------------------

  async getPrefs(userId: string) {
    const row = await this.prisma.userPreferences.findUnique({
      where: { userId }, select: { notifications: true },
    });
    return parsePrefs(row?.notifications);
  }

  /** Merge — never wholesale replace — so one PATCH can't wipe other keys. */
  async updatePrefs(userId: string, patch: NotificationPrefs) {
    const err = validatePrefs(patch);
    if (err) throw new BadRequestException(err);
    const current = await this.getPrefs(userId);
    const merged: NotificationPrefs = {
      ...current,
      ...patch,
      kinds: { ...current.kinds, ...patch.kinds },
      quietHours: patch.quietHours ?? current.quietHours,
    };
    await this.prisma.userPreferences.upsert({
      where: { userId },
      create: { userId, notifications: merged as object },
      update: { notifications: merged as object },
    });
    return merged;
  }

  // ---- devices -----------------------------------------------------------

  async registerDevice(userId: string, kind: string, pushToken: string) {
    const existing = await this.prisma.userDevice.findFirst({
      where: { userId, pushToken },
    });
    if (existing) {
      return this.prisma.userDevice.update({
        where: { id: existing.id },
        data: { kind, lastSeenAt: new Date() },
        select: { id: true, kind: true, lastSeenAt: true },
      });
    }
    return this.prisma.userDevice.create({
      data: { userId, kind, pushToken },
      select: { id: true, kind: true, lastSeenAt: true },
    });
  }
}
