import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaKind, Prisma, type User } from '@prisma/client';
import type { Queue } from 'bullmq';
import { validateUploadRequest } from '../../common/media-policy';
import { idOrPublicRef } from '../../common/identifiers';
import { StorageService } from '../../common/storage';
import type { AppConfig } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { MEDIA_QUEUE_TOKEN } from './media.constants';

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/heic': 'heic', 'image/heif': 'heif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
  'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'weba',
};

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService<AppConfig, true>,
    @Inject(MEDIA_QUEUE_TOKEN) private readonly queue: Queue,
  ) {}

  /** Caller must own the report (or be staff); report must not be retracted. */
  private async assertAttachable(reportId: string, user: User) {
    const report = await this.prisma.intelReport.findFirst({
      where: { ...idOrPublicRef(reportId), deletedAt: null },
      select: { id: true, authorId: true, lifecycle: true },
    });
    if (!report) throw new NotFoundException('Report not found');
    if (report.authorId !== user.id && user.role === 'USER') {
      throw new ForbiddenException('Only the author can attach media');
    }
    if (report.lifecycle === 'RETRACTED' || report.lifecycle === 'REMOVED') {
      throw new BadRequestException('Media cannot be attached to a withdrawn report');
    }
    return report;
  }

  async signUpload(
    reportId: string,
    user: User,
    dto: { kind: MediaKind; contentType: string; byteSize: number; sha256?: string },
  ) {
    const report = await this.assertAttachable(reportId, user);
    const caps = this.config.get('media', { infer: true }).maxBytes;
    const verdict = validateUploadRequest(dto, caps);
    if (!verdict.ok) throw new BadRequestException(verdict.reason);

    const mediaId = crypto.randomUUID();
    const ext = EXT_BY_MIME[dto.contentType.toLowerCase()] ?? 'bin';
    const key = `reports/${report.id}/${mediaId}.${ext}`;
    const signed = await this.storage.signUpload(key, dto.contentType, dto.byteSize);

    await this.prisma.intelMedia.create({
      data: {
        id: mediaId,
        reportId: report.id,
        kind: dto.kind,
        storageKey: key,
        url: this.storage.publicUrl(key),
        mimeType: dto.contentType.toLowerCase(),
        byteSize: dto.byteSize,
        sha256: dto.sha256?.toLowerCase() ?? null,
        position: await this.prisma.intelMedia.count({ where: { reportId: report.id } }),
      },
    });
    return { mediaId, ...signed };
  }

  // ── Resumable multipart uploads ─────────────────────────────────────────
  // Large media travels as S3 multipart parts: the client PUTs each part to a
  // presigned URL and can re-sign missing parts after a disconnect instead of
  // restarting the whole object. Sessions live on `uploadMeta` and are cleared
  // on complete/abort.

  private static readonly MIN_PART = 5 * 1024 * 1024;
  private static readonly MAX_PART = 64 * 1024 * 1024;

  async signMultipart(
    reportId: string,
    user: User,
    dto: { kind: MediaKind; contentType: string; byteSize: number; sha256?: string; partSize: number },
  ) {
    const report = await this.assertAttachable(reportId, user);
    const caps = this.config.get('media', { infer: true }).maxBytes;
    const verdict = validateUploadRequest(dto, caps);
    if (!verdict.ok) throw new BadRequestException(verdict.reason);
    if (dto.partSize < MediaService.MIN_PART || dto.partSize > MediaService.MAX_PART) {
      throw new BadRequestException('Part size must be between 5 and 64 MiB');
    }
    const partCount = Math.ceil(dto.byteSize / dto.partSize);
    if (partCount < 2) {
      throw new BadRequestException('Use the single-shot sign endpoint for small uploads');
    }
    if (partCount > 1000) throw new BadRequestException('Too many parts');

    const mediaId = crypto.randomUUID();
    const ext = EXT_BY_MIME[dto.contentType.toLowerCase()] ?? 'bin';
    const key = `reports/${report.id}/${mediaId}.${ext}`;
    const uploadId = await this.storage.createMultipart(key, dto.contentType);
    const partUrls = await Promise.all(
      Array.from({ length: partCount }, async (_, i) => ({
        part: i + 1,
        url: await this.storage.signPart(key, uploadId, i + 1),
      })),
    );

    await this.prisma.intelMedia.create({
      data: {
        id: mediaId,
        reportId: report.id,
        kind: dto.kind,
        storageKey: key,
        url: this.storage.publicUrl(key),
        mimeType: dto.contentType.toLowerCase(),
        byteSize: dto.byteSize,
        sha256: dto.sha256?.toLowerCase() ?? null,
        position: await this.prisma.intelMedia.count({ where: { reportId: report.id } }),
        uploadMeta: { uploadId, partSize: dto.partSize, partCount, createdAt: new Date().toISOString() },
      },
    });
    return { mediaId, uploadId, key, partSize: dto.partSize, partUrls };
  }

  /** Re-sign part URLs for an in-flight session — the resume path. */
  async resignParts(reportId: string, mediaId: string, user: User, parts: number[]) {
    const media = await this.sessionMedia(reportId, mediaId, user);
    const meta = media.uploadMeta as { uploadId: string; partCount: number } | null;
    if (!meta?.uploadId) throw new BadRequestException('No active upload session for this media');
    const wanted = parts.length ? parts : Array.from({ length: meta.partCount }, (_, i) => i + 1);
    const partUrls = [];
    for (const p of wanted) {
      if (p < 1 || p > meta.partCount) continue;
      partUrls.push({ part: p, url: await this.storage.signPart(media.storageKey!, meta.uploadId, p) });
    }
    return { mediaId, uploadId: meta.uploadId, partUrls };
  }

  async completeMultipart(
    reportId: string,
    mediaId: string,
    user: User,
    parts: { partNumber: number; etag: string }[],
  ) {
    const media = await this.sessionMedia(reportId, mediaId, user);
    const meta = media.uploadMeta as { uploadId: string; partCount: number } | null;
    if (!meta?.uploadId) throw new BadRequestException('No active upload session for this media');
    // Browsers may not receive ETag response headers (CORS) — fall back to
    // listing the parts server-side; either way the count must match.
    let resolved = parts;
    if (!resolved.length || resolved.length !== meta.partCount) {
      resolved = await this.storage.listParts(media.storageKey!, meta.uploadId);
    }
    if (resolved.length !== meta.partCount) {
      throw new BadRequestException(`Expected ${meta.partCount} parts, found ${resolved.length}`);
    }
    await this.storage.completeMultipart(media.storageKey!, meta.uploadId, resolved);
    await this.prisma.intelMedia.update({
      where: { id: media.id },
      data: { uploadMeta: Prisma.JsonNull },
    });
    return this.complete(reportId, mediaId, user);
  }

  async abortMultipart(reportId: string, mediaId: string, user: User) {
    const media = await this.sessionMedia(reportId, mediaId, user);
    const meta = media.uploadMeta as { uploadId: string } | null;
    if (meta?.uploadId && media.storageKey) {
      await this.storage.abortMultipart(media.storageKey, meta.uploadId);
    }
    await this.prisma.intelMedia.update({ where: { id: media.id }, data: { uploadMeta: Prisma.JsonNull } });
    return { mediaId, aborted: true };
  }

  private async sessionMedia(reportId: string, mediaId: string, user: User) {
    await this.assertAttachable(reportId, user);
    const media = await this.prisma.intelMedia.findFirst({
      where: { id: mediaId, reportId: (await this.reportUuid(reportId)) },
    });
    if (!media?.storageKey) throw new NotFoundException('Media not found');
    return media;
  }

  /** Verify the object landed with the declared size, then queue processing. */
  async complete(
    reportId: string,
    mediaId: string,
    user: User,
    opts?: { trimStartSec?: number; trimEndSec?: number },
  ) {
    await this.assertAttachable(reportId, user);
    const media = await this.prisma.intelMedia.findFirst({
      where: { id: mediaId, reportId: (await this.reportUuid(reportId)) },
    });
    if (!media?.storageKey) throw new NotFoundException('Media not found');

    const head = await this.storage.headObject(media.storageKey).catch(() => null);
    if (!head) {
      throw new BadRequestException('Upload not found in storage — upload first, then complete');
    }
    if (media.byteSize != null && Math.abs(head.byteSize - media.byteSize) > 0) {
      throw new BadRequestException('Stored object size does not match the signed upload');
    }

    await this.prisma.intelMedia.update({
      where: { id: media.id },
      data: { processingStatus: 'PROCESSING' },
    });
    await this.queue.add('media.process', {
      mediaId: media.id,
      key: media.storageKey,
      kind: media.kind,
      claimedMime: media.mimeType,
      trimStartSec: opts?.trimStartSec ?? null,
      trimEndSec: opts?.trimEndSec ?? null,
    });
    return { mediaId: media.id, status: 'PROCESSING' };
  }

  private async reportUuid(idOrRef: string) {
    const r = await this.prisma.intelReport.findFirst({
      where: idOrPublicRef(idOrRef),
      select: { id: true },
    });
    if (!r) throw new NotFoundException('Report not found');
    return r.id;
  }

  async remove(reportId: string, mediaId: string, user: User) {
    const report = await this.assertAttachable(reportId, user);
    const media = await this.prisma.intelMedia.findFirst({
      where: { id: mediaId, reportId: report.id },
    });
    if (!media) throw new NotFoundException('Media not found');
    await this.prisma.intelMedia.delete({ where: { id: media.id } });
    return { mediaId: media.id, deleted: true };
  }
}
