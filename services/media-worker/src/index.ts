/**
 * OUR INTEL — media worker.
 *
 * Consumes `media-processing` jobs:
 *   1. Downloads the stored object, sniffs magic bytes — executables and
 *      claimed/detected mismatches fail the media row (file kept for audit,
 *      never served as media).
 *   2. Images: generates a thumbnail + compressed web variant via sharp.
 *      Originals are always preserved untouched.
 *   3. Video/audio: marked READY after integrity check (transcode requires
 *      ffmpeg — deliberately out of the local worker's scope).
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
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
  const { mediaId, key, kind, claimedMime } = job.data as {
    mediaId: string; key: string; kind: string; claimedMime: string | null;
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

  if (kind === 'IMAGE') {
    const img = sharp(bytes, { failOn: 'truncated' });
    const meta = await img.metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;

    const thumb = await sharp(bytes)
      .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    thumbKey = key.replace(/(\.[^.]+)?$/, '.thumb.jpg');
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET, Key: thumbKey, Body: thumb, ContentType: 'image/jpeg',
    }));

    // Compressed web variant when the original is heavy (>2MP or >1MB).
    if ((width ?? 0) * (height ?? 0) > 2_000_000 || bytes.length > 1_000_000) {
      const web = await sharp(bytes)
        .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
      const webKey = key.replace(/(\.[^.]+)?$/, '.webp');
      await s3.send(new PutObjectCommand({
        Bucket: BUCKET, Key: webKey, Body: web, ContentType: 'image/webp',
      }));
    }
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
    },
  });
  logger.info({ mediaId, kind, detected }, 'media processed');
  return { processed: true };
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
