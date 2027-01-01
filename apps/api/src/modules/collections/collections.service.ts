import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { CollectionKind, GeoTargetType } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

const GEO_INCLUDE = {
  country: { select: { name: true, iso2: true } },
  adminArea: { select: { name: true } },
  locality: { select: { name: true } },
  landmark: { select: { name: true } },
} as const;

@Injectable()
export class CollectionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.collection, q, {
      where: { ownerId: userId, deletedAt: null },
      include: {
        _count: { select: { items: true, geoFollows: true } },
        geoFollows: { include: GEO_INCLUDE },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  create(userId: string, dto: { name: string; isPrivate?: boolean; kind?: CollectionKind }) {
    return this.prisma.collection.create({
      data: {
        ownerId: userId,
        name: dto.name,
        kind: dto.kind ?? 'CUSTOM',
        visibility: dto.isPrivate ? 'RESTRICTED' : 'PUBLIC',
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.ownedCollection(userId, id);
    await this.prisma.collection.update({ where: { id }, data: { deletedAt: new Date() } });
    return { deleted: true };
  }

  private async ownedCollection(userId: string, id: string, kind?: CollectionKind) {
    const c = await this.prisma.collection.findFirst({
      where: { id, ownerId: userId, deletedAt: null, ...(kind ? { kind } : {}) },
      select: { id: true },
    });
    if (!c) throw new NotFoundException('Collection not found');
    return c;
  }

  // ---- WATCH collections — named groups of followed places ----------

  private geoTargetField(type: GeoTargetType) {
    const map = {
      COUNTRY: 'countryId',
      ADMIN_AREA: 'adminAreaId',
      LOCALITY: 'localityId',
      LANDMARK: 'landmarkId',
    } as const;
    const fk = map[type];
    if (!fk) throw new BadRequestException(`Unknown geo target type '${type}'`);
    return fk;
  }

  /** Follow an area and file it under a WATCH collection. */
  async addArea(userId: string, collectionId: string, type: GeoTargetType, geoId: string) {
    const collection = await this.ownedCollection(userId, collectionId, 'WATCH');
    const fk = this.geoTargetField(type);
    const existing = await this.prisma.geoFollow.findFirst({
      where: { userId, targetType: type, [fk]: geoId },
    });
    if (existing) {
      return this.prisma.geoFollow.update({
        where: { id: existing.id },
        data: { collectionId: collection.id },
        include: GEO_INCLUDE,
      });
    }
    return this.prisma.geoFollow.create({
      data: { userId, targetType: type, [fk]: geoId, collectionId: collection.id },
      include: GEO_INCLUDE,
    });
  }

  /** Remove an area from a WATCH collection (and stop following it). */
  async removeArea(userId: string, collectionId: string, followId: string) {
    await this.ownedCollection(userId, collectionId, 'WATCH');
    await this.prisma.geoFollow.deleteMany({
      where: { id: followId, userId, collectionId },
    });
    return { removed: true };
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
