import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { assertNotRestricted } from '../../common/restrictions';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

@Injectable()
export class MessagingService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(conversationId: string, userId: string) {
    const member = await this.prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
    });
    if (!member) throw new ForbiddenException('Not a member of this conversation');
    return member;
  }

  async conversations(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.conversation, q, {
      where: { members: { some: { userId } } },
      include: {
        members: {
          include: {
            user: { select: { handle: true, profile: { select: { displayName: true, avatarUrl: true } } } },
          },
        },
        messages: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, body: true, senderId: true, createdAt: true },
        },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** Direct conversation — reuses the existing 1:1 room if one exists. */
  async openDirect(userId: string, otherUserId: string) {
    if (userId === otherUserId) throw new BadRequestException('Cannot message yourself');
    const other = await this.prisma.user.findFirst({
      where: { id: otherUserId, status: 'ACTIVE', deletedAt: null },
      select: { id: true },
    });
    if (!other) throw new NotFoundException('User not found');
    const blocked = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: userId, blockedId: otherUserId },
          { blockerId: otherUserId, blockedId: userId },
        ],
      },
    });
    if (blocked) throw new ForbiddenException('Messaging is not available');

    const existing = await this.prisma.conversation.findFirst({
      where: {
        isGroup: false,
        AND: [
          { members: { some: { userId } } },
          { members: { some: { userId: otherUserId } } },
        ],
      },
      include: { members: true },
    });
    if (existing && existing.members.length === 2) return existing;

    return this.prisma.conversation.create({
      data: {
        isGroup: false,
        members: { create: [{ userId }, { userId: otherUserId }] },
      },
      include: { members: true },
    });
  }

  async messages(userId: string, conversationId: string, q: CursorQueryDto) {
    await this.assertMember(conversationId, userId);
    const page = await paginateById(this.prisma.message, q, {
      where: { conversationId, deletedAt: null },
      include: { sender: { select: { handle: true, profile: { select: { displayName: true } } } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async send(userId: string, conversationId: string, body: string) {
    await assertNotRestricted(this.prisma, userId, 'MESSAGE');
    await this.assertMember(conversationId, userId);
    return this.prisma.message.create({
      data: { conversationId, senderId: userId, body },
      include: { sender: { select: { handle: true } } },
    });
  }
}
