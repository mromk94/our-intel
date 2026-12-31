import { Injectable, NotFoundException } from '@nestjs/common';
import type { MediaKind } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class EvidenceService {
  constructor(private readonly prisma: PrismaService) {}

  async submit(submitterId: string, reportIdOrRef: string, dto: { kind: MediaKind; url: string; note?: string }) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportIdOrRef), deletedAt: null },
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    return this.prisma.intelEvidence.create({
      data: { reportId: report.id, submitterId, kind: dto.kind, url: dto.url, note: dto.note },
    });
  }

  async listForReport(reportIdOrRef: string) {
    const report = await this.prisma.intelReport.findFirst({
      where: idOrPublicRef(reportIdOrRef),
      select: { id: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    return this.prisma.intelEvidence.findMany({
      where: { reportId: report.id, status: { not: 'REJECTED' } },
      orderBy: { createdAt: 'asc' },
      include: { submitter: { select: { handle: true } } },
    });
  }
}
