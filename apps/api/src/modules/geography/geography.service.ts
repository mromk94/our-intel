import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

@Injectable()
export class GeographyService {
  constructor(private readonly prisma: PrismaService) {}

  listCountries() {
    return this.prisma.country.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, iso2: true, iso3: true, name: true },
    });
  }

  async listAdminAreas(countryId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.administrativeArea, q, {
      where: { countryId },
      select: {
        id: true, name: true, code: true, level: true, parentId: true, createdAt: true,
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async listLocalities(adminAreaId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.locality, q, {
      where: { adminAreaId },
      select: { id: true, name: true, kind: true, adminAreaId: true, createdAt: true },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  listLandmarks(localityId: string) {
    return this.prisma.landmark.findMany({
      where: { localityId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, kind: true },
    });
  }
}
