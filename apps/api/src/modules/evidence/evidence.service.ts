import { Injectable, NotFoundException } from '@nestjs/common';
import type { MediaKind } from '@prisma/client';
import { idOrPublicRef } from '../../common/identifiers';
import { recordReputation } from '../../common/reputation';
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
    return this.prisma.$transaction(async (tx) => {
      const evidence = await tx.intelEvidence.create({
        data: { reportId: report.id, submitterId, kind: dto.kind, url: dto.url, note: dto.note },
      });
      await recordReputation(tx, {
        userId: submitterId, kind: 'EVIDENCE_CONTRIBUTION',
        subjectType: 'intel_report', subjectId: report.id,
      });
      return evidence;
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
