import { Injectable, NotFoundException } from '@nestjs/common';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { paginateById, type CursorQueryDto } from '../../common/pagination/cursor';

@Injectable()
export class IncidentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: CursorQueryDto) {
    const page = await paginateById(this.prisma.incident, q, {
      where: { deletedAt: null },
      select: {
        id: true, publicRef: true, title: true, summary: true, status: true,
        startedAt: true, resolvedAt: true, createdAt: true,
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        _count: { select: { reports: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async findOne(id: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { ...idOrPublicRef(id), deletedAt: null },
      include: {
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        updates: { orderBy: { createdAt: 'desc' }, take: 20 },
        locations: true,
        reports: {
          include: {
            report: {
              select: {
                id: true, publicRef: true, title: true, description: true,
                verificationStatus: true, publishedAt: true,
              },
            },
          },
        },
      },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    return incident;
  }

  async create(dto: { title: string; summary?: string; countryId: string; adminAreaId?: string; categoryId?: string }) {
    const year = new Date().getUTCFullYear();
    const [{ n }] = await this.prisma.$queryRaw<[{ n: bigint }]>`
      SELECT count(*)::bigint AS n FROM incidents WHERE public_ref LIKE ${`INC-${year}-%`}`;
    return this.prisma.incident.create({
      data: {
        publicRef: `INC-${year}-${String(Number(n) + 1).padStart(4, '0')}`,
        ...dto,
      },
    });
  }

  async linkReport(incidentId: string, reportId: string) {
    const [incident, report] = await Promise.all([
      this.prisma.incident.findFirst({ where: idOrPublicRef(incidentId), select: { id: true } }),
      this.prisma.intelReport.findFirst({ where: idOrPublicRef(reportId), select: { id: true } }),
    ]);
    if (!incident) throw new NotFoundException('Incident not found');
    if (!report) throw new NotFoundException('Report not found');
    return this.prisma.incidentReport.upsert({
      where: { incidentId_reportId: { incidentId: incident.id, reportId: report.id } },
      create: { incidentId: incident.id, reportId: report.id },
      update: {},
    });
  }
}
