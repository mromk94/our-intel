import { Injectable, NotFoundException } from '@nestjs/common';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

@Injectable()
export class CollectionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.collection, q, {
      where: { ownerId: userId, deletedAt: null },
      include: { _count: { select: { items: true } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  create(userId: string, dto: { name: string; isPrivate?: boolean }) {
    return this.prisma.collection.create({
      data: {
        ownerId: userId,
        name: dto.name,
        visibility: dto.isPrivate ? 'RESTRICTED' : 'PUBLIC',
      },
    });
  }

  private async ownedCollection(userId: string, id: string) {
    const c = await this.prisma.collection.findFirst({
      where: { id, ownerId: userId, deletedAt: null },
      select: { id: true },
    });
    if (!c) throw new NotFoundException('Collection not found');
    return c;
  }

  async addItem(userId: string, collectionId: string, reportId: string) {
    const collection = await this.ownedCollection(userId, collectionId);
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportId), deletedAt: null },
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    return this.prisma.collectionItem.upsert({
      where: { collectionId_reportId: { collectionId: collection.id, reportId: report.id } },
      create: { collectionId: collection.id, reportId: report.id },
      update: {},
    });
  }

  async removeItem(userId: string, collectionId: string, reportId: string) {
    const collection = await this.ownedCollection(userId, collectionId);
    const report = await this.prisma.intelReport.findFirst({
      where: idOrPublicRef(reportId),
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    await this.prisma.collectionItem.deleteMany({
      where: { collectionId: collection.id, reportId: report.id },
    });
    return { saved: false };
  }
}
