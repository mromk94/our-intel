/**
 * OUR INTEL — media worker.
 *
 * Consumes `media-processing` jobs:
 *   1. Downloads the stored object, sniffs magic bytes — executables and
 *      claimed/detected mismatches fail the media row (file kept for audit,
 *      never served as media).
 *   2. Images: generates a thumbnail + compressed web variant via sharp.
 *      Originals are always preserved untouched.
 *   3. Video (ffmpeg/ffprobe on PATH or FFMPEG_PATH/FFPROBE_PATH):
 *      probes metadata, generates a poster frame + mobile renditions
 *      (360p/720p mp4), enforces the 60s Clips cap, stores the rendition
 *      ladder on the media row for adaptive playback. Without ffmpeg the
 *      row is still marked READY (metadata-only) — transcode degrades
 *      gracefully instead of stalling the pipeline.
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { pino } from 'pino';
import sharp from 'sharp';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';

const SERVICE_NAME = 'media-worker';
const QUEUE_NAME = 'media-processing';
const PORT = parseInt(process.env.MEDIA_WORKER_PORT ?? '3020', 10);

const logger = pino({ name: SERVICE_NAME, level: process.env.LOG_LEVEL ?? 'info' });

const prisma = new PrismaClient();

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  region: process.env.S3_REGION ?? 'us-east-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY ?? 'our_intel_dev',
    secretAccessKey: process.env.S3_SECRET_KEY ?? 'change_me_dev_only',
  },
});
const BUCKET = process.env.S3_BUCKET ?? 'our-intel-media-dev';
const PUBLIC_BASE = (process.env.S3_PUBLIC_URL || `${process.env.S3_ENDPOINT ?? 'http://localhost:9000'}/${BUCKET}`).replace(/\/$/, '');

// ---- magic-byte sniffing (mirrors api/src/common/media-policy.ts) ----------
const FORBIDDEN: Array<{ name: string; bytes: number[]; offset?: number }> = [
  { name: 'PE/EXE', bytes: [0x4d, 0x5a] },
  { name: 'ELF', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { name: 'Mach-O', bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { name: 'Mach-O', bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { name: 'Mach-O', bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { name: 'Mach-O', bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { name: 'script-shebang', bytes: [0x23, 0x21, 0x2f] },
];
const KNOWN: Array<{ mime: string; bytes: number[]; offset?: number }> = [
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { mime: 'image/webp', bytes: [0x57, 0x45, 0x42, 0x50], offset: 8 },
  { mime: 'video/mp4', bytes: [0x66, 0x74, 0x79, 0x70], offset: 4 },
  { mime: 'audio/mpeg', bytes: [0x49, 0x44, 0x33] },
  { mime: 'audio/mpeg', bytes: [0xff, 0xfb] },
  { mime: 'audio/mpeg', bytes: [0xff, 0xf3] },
  { mime: 'audio/mpeg', bytes: [0xff, 0xf2] },
  { mime: 'audio/wav', bytes: [0x57, 0x41, 0x56, 0x45], offset: 8 },
  { mime: 'audio/ogg', bytes: [0x4f, 0x67, 0x67, 0x53] },
];

// Derivatives are immutable — content-addressed by media id — so they cache
// forever. Originals are never republished (PUT on the same key) so a long
// max-age is safe; invalidation happens by row deletion, not overwrite.
const CACHE_DERIVATIVE = 'public, max-age=31536000, immutable';

const hit = (buf: Buffer, s: { bytes: number[]; offset?: number }) => {
  const off = s.offset ?? 0;
  return buf.length >= off + s.bytes.length && s.bytes.every((b, i) => buf[off + i] === b);
};

function sniff(head: Buffer): { detected: string | null; forbidden: string | null } {
  for (const f of FORBIDDEN) if (hit(head, f)) return { detected: null, forbidden: f.name };
  for (const s of KNOWN) if (hit(head, s)) return { detected: s.mime, forbidden: null };
  return { detected: null, forbidden: null };
}

const EQUIV: Record<string, string[]> = {
  'video/mp4': ['video/mp4', 'video/quicktime', 'audio/mp4', 'video/webm'],
  'video/quicktime': ['video/mp4', 'video/quicktime'],
  'audio/wav': ['audio/wav', 'audio/x-wav'],
  'audio/ogg': ['audio/ogg', 'audio/webm'],
};

function matchesClaim(detected: string | null, claimed: string | null) {
  if (!detected || !claimed) return false;
  return detected === claimed || (EQUIV[detected]?.includes(claimed) ?? false);
}

// ---------------------------------------------------------------------------
async function fetchObject(key: string): Promise<Buffer> {
  const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const chunks: Buffer[] = [];
  for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function processMedia(job: Job) {
  const { mediaId, key, kind, claimedMime, trimStartSec, trimEndSec } = job.data as {
    mediaId: string; key: string; kind: string; claimedMime: string | null;
    trimStartSec: number | null; trimEndSec: number | null;
  };

  const bytes = await fetchObject(key);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const { detected, forbidden } = sniff(bytes.subarray(0, 16));

  if (forbidden || !matchesClaim(detected, claimedMime)) {
    await prisma.intelMedia.update({
      where: { id: mediaId },
      data: { processingStatus: 'FAILED', sha256 },
    });
    logger.warn({ mediaId, forbidden, detected, claimedMime }, 'media rejected at integrity check');
    return { processed: false, rejected: forbidden ?? 'type_mismatch' };
  }

  let thumbKey: string | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let durationSec: number | null = null;
  let renditions: RenditionOut[] | null = null;

  if (kind === 'VIDEO' && (await ffmpegAvailable())) {
    const media = await prisma.intelMedia.findUnique({
      where: { id: mediaId },
      select: { report: { select: { reportType: true } } },
    });
    const video = await processVideo(bytes, key, media?.report.reportType ?? null, {
      start: trimStartSec, end: trimEndSec,
    });
    if (video.fail) {
      await prisma.intelMedia.update({
        where: { id: mediaId },
        data: { processingStatus: 'FAILED', sha256 },
      });
      logger.warn({ mediaId, reason: video.fail }, 'video rejected');
      return { processed: false, rejected: video.fail };
    }
    width = video.width;
    height = video.height;
    durationSec = video.durationSec;
    thumbKey = video.thumbKey;
    renditions = video.renditions;
  } else if (kind === 'IMAGE') {
    // `.rotate()` bakes EXIF orientation into pixels; every derivative is a
    // re-encode, which sharp performs WITHOUT metadata — EXIF (GPS, camera,
    // timestamps) never reaches a public derivative. The original object is
    // untouched and remains the restricted evidence file.
    const img = sharp(bytes, { failOn: 'truncated' }).rotate();
    const meta = await img.metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;
    const hasAlpha = meta.hasAlpha === true;

    const image = await processImage(img, key, hasAlpha);
    renditions = image.renditions;
    thumbKey = image.thumbKey;
  }

  await prisma.intelMedia.update({
    where: { id: mediaId },
    data: {
      processingStatus: 'READY',
      sha256,
      width,
      height,
      durationSec,
      thumbnailUrl: thumbKey ? `${PUBLIC_BASE}/${thumbKey}` : null,
      renditions: renditions == null ? undefined : (renditions as unknown as import('@prisma/client').Prisma.InputJsonValue),
      processingMeta: {
        pipeline: 'media-worker@p11',
        processedAt: new Date().toISOString(),
        sharpVersion: sharp.versions.sharp,
        ffmpeg: kind === 'VIDEO' ? renditions != null : undefined,
        originalPreserved: true,
        // Derivative objects are re-encoded without metadata — location and
        // device EXIF never reach them; provenance stays on the original row.
        exifPolicy: 'derivatives-stripped',
      } as import('@prisma/client').Prisma.InputJsonValue,
    },
  });
  logger.info({ mediaId, kind, detected }, 'media processed');
  return { processed: true };
}

// ---------------------------------------------------------------------------
// Video processing — ffprobe/ffmpeg gated on availability.
// ---------------------------------------------------------------------------
const execFileAsync = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH ?? 'ffprobe';
const CLIPS_MAX_SEC = 61; // 60s cap + 1s muxing grace

async function probe(path: string): Promise<{ width: number | null; height: number | null; durationSec: number | null }> {
  const { stdout } = await execFileAsync(FFPROBE, [
    '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', path,
  ]);
  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number }[];
  };
  const video = info.streams?.find((s) => s.codec_type === 'video');
  return {
    width: video?.width ?? null,
    height: video?.height ?? null,
    durationSec: info.format?.duration ? Math.round(parseFloat(info.format.duration) * 10) / 10 : null,
  };
}

const RENDITIONS = [
  { label: '240p', height: 240, bitrateKbps: 350 },
  { label: '360p', height: 360, bitrateKbps: 600 },
  { label: '720p', height: 720, bitrateKbps: 1800 },
] as const;

interface RenditionOut {
  label: string; url: string; width: number; height: number;
  format?: string; bytes?: number; sha256?: string; bitrateKbps?: number;
}

// ---------------------------------------------------------------------------
// Image ladder (Prompt 11) — each public derivative is a separate object.
// WebP carries the whole ladder (alpha-safe, ~30% smaller than JPEG); AVIF
// mirrors the two display sizes where the encoder supports it; `tiny` is a
// JPEG blur-up placeholder (or WebP when alpha matters). Clients pick by
// label/width — never download `hires` for a feed slot.
// ---------------------------------------------------------------------------
const IMAGE_VARIANTS = [
  { label: 'tiny', width: 32, format: 'jpeg', quality: 62 },
  { label: 'thumb', width: 320, format: 'webp', quality: 76 },
  { label: 'standard', width: 1280, format: 'webp', quality: 78 },
  { label: 'hires', width: 2560, format: 'webp', quality: 80 },
  { label: 'standard_avif', width: 1280, format: 'avif', quality: 50 },
  { label: 'hires_avif', width: 2560, format: 'avif', quality: 48 },
] as const;

async function processImage(
  img: sharp.Sharp,
  key: string,
  hasAlpha: boolean,
): Promise<{ thumbKey: string | null; renditions: RenditionOut[] }> {
  const meta = await img.metadata();
  const srcW = meta.width ?? 0;
  const renditions: RenditionOut[] = [];
  let thumbKey: string | null = null;

  for (const v of IMAGE_VARIANTS) {
    // Never upscale — variants wider than the source add nothing.
    if (v.width > Math.max(srcW, 64) && v.label !== 'tiny') continue;
    // JPEG flattens alpha to black — swap tiny to WebP for alpha sources.
    const format = v.format === 'jpeg' && hasAlpha ? 'webp' : v.format;
    const ext = format === 'jpeg' ? 'jpg' : format;
    try {
      const pipeline = img.clone().resize(v.width, null, {
        fit: 'inside',
        withoutEnlargement: true,
      });
      const buf = await (
        format === 'avif'
          ? pipeline.avif({ quality: v.quality, effort: 4 })
          : format === 'webp'
            ? pipeline.webp({ quality: v.quality })
            : pipeline.jpeg({ quality: v.quality, mozjpeg: true })
      ).toBuffer({ resolveWithObject: true });

      const outKey = key.replace(/(\.[^.]+)?$/, `.${v.label}.${ext}`);
      await s3.send(new PutObjectCommand({
        Bucket: BUCKET, Key: outKey, Body: buf.data,
        ContentType: `image/${format === 'jpeg' ? 'jpeg' : format}`,
        CacheControl: CACHE_DERIVATIVE,
      }));
      if (v.label === 'thumb') thumbKey = outKey;
      renditions.push({
        label: v.label,
        url: `${PUBLIC_BASE}/${outKey}`,
        width: buf.info.width,
        height: buf.info.height,
        format,
        bytes: buf.info.size,
        sha256: createHash('sha256').update(buf.data).digest('hex'),
      });
    } catch (e) {
      // e.g. AVIF unsupported in this sharp build — ladder degrades, not stalls.
      logger.warn({ label: v.label, err: String(e) }, 'image variant failed — skipping');
    }
  }
  return { thumbKey, renditions };
}

async function processVideo(
  bytes: Buffer,
  key: string,
  reportType: string | null,
  trim: { start: number | null; end: number | null },
): Promise<{
  width: number | null; height: number | null; durationSec: number | null;
  thumbKey: string | null; renditions: RenditionOut[]; fail?: string;
}> {
  const dir = mkdtempSync(join(tmpdir(), 'oi-video-'));
  try {
    const src = join(dir, 'src');
    writeFileSync(src, bytes);
    const meta = await probe(src).catch(() => ({ width: null, height: null, durationSec: null }));

    // Trim window — applies to renditions/poster; the original is intact.
    const trimArgs: string[] = [];
    let effectiveDuration = meta.durationSec;
    if (trim.start != null && trim.start > 0) trimArgs.push('-ss', String(trim.start));
    if (trim.end != null && trim.end > (trim.start ?? 0)) {
      trimArgs.push('-to', String(trim.end));
      effectiveDuration = trim.end - (trim.start ?? 0);
    }

    // Clips cap — enforced on the *effective* (post-trim) duration.
    if (reportType === 'CLIP' && effectiveDuration != null && effectiveDuration > CLIPS_MAX_SEC) {
      return { ...meta, thumbKey: null, renditions: [], fail: `duration ${effectiveDuration}s exceeds the 60s Clips limit` };
    }
    meta.durationSec = effectiveDuration ?? meta.durationSec;

    // Poster frame at 0.5s (or first frame for very short clips).
    const posterPath = join(dir, 'poster.jpg');
    let thumbKey: string | null = null;
    try {
      await execFileAsync(FFMPEG, [
        '-y', '-ss', String((trim.start ?? 0) + 0.5), '-i', src, '-frames:v', '1',
        '-vf', "scale='min(480,iw)':-2", '-q:v', '4', posterPath,
      ]);
      thumbKey = key.replace(/(\.[^.]+)?$/, '.poster.jpg');
      await s3.send(new PutObjectCommand({
        Bucket: BUCKET, Key: thumbKey, Body: readFileSync(posterPath),
        ContentType: 'image/jpeg', CacheControl: CACHE_DERIVATIVE,
      }));
    } catch (e) {
      logger.warn({ err: String(e) }, 'poster generation failed — continuing without');
    }

    // Mobile-friendly rendition ladder (h264/aac mp4, scale-to-height).
    const renditions: RenditionOut[] = [];
    for (const r of RENDITIONS) {
      if (meta.height != null && meta.height <= r.height) continue; // no upscaling
      const outPath = join(dir, `${r.label}.mp4`);
      try {
        await execFileAsync(FFMPEG, [
          '-y', ...trimArgs, '-i', src,
          '-vf', `scale=-2:${r.height}`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28',
          '-b:v', `${r.bitrateKbps}k`, '-maxrate', `${r.bitrateKbps}k`, '-bufsize', `${r.bitrateKbps * 2}k`,
          '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
          outPath,
        ]);
        const outKey = key.replace(/(\.[^.]+)?$/, `.${r.label}.mp4`);
        const outBytes = readFileSync(outPath);
        await s3.send(new PutObjectCommand({
          Bucket: BUCKET, Key: outKey, Body: outBytes,
          ContentType: 'video/mp4', CacheControl: CACHE_DERIVATIVE,
        }));
        renditions.push({
          label: r.label, url: `${PUBLIC_BASE}/${outKey}`,
          width: Math.round(((meta.width ?? 0) * r.height) / Math.max(1, meta.height ?? 1)),
          height: r.height, bitrateKbps: r.bitrateKbps,
          bytes: outBytes.length,
          sha256: createHash('sha256').update(outBytes).digest('hex'),
        });
      } catch (e) {
        logger.warn({ label: r.label, err: String(e) }, 'rendition failed — skipping');
      }
    }
    return { ...meta, thumbKey, renditions };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function ffmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync(FFPROBE, ['-version']);
    await execFileAsync(FFMPEG, ['-version']);
    return true;
  } catch {
    return false;
  }
}

const connection = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6380', {
  maxRetriesPerRequest: null,
  retryStrategy: (times) => Math.min(times * 500, 5_000),
});

const worker = new Worker(QUEUE_NAME, processMedia, { connection, concurrency: 4 });

worker.on('failed', (job, err) =>
  logger.error({ jobId: job?.id, err: err.message }, 'job failed'),
);
worker.on('error', (err) => logger.error({ err: err.message }, 'worker error'));

const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok', service: SERVICE_NAME, queue: QUEUE_NAME,
      redis: connection.status === 'ready' ? 'up' : connection.status,
      timestamp: new Date().toISOString(),
    }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
});

server.listen(PORT, () => {
  logger.info({ port: PORT, queue: QUEUE_NAME }, `${SERVICE_NAME} listening for jobs`);
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await worker.close();
  await prisma.$disconnect();
  connection.disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
