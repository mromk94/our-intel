import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/configuration';

type StorageCfg = AppConfig['storage'];

/**
 * S3-compatible object storage. Dev = MinIO (docker-compose), prod = R2 —
 * identical presigned-PUT contract. Buckets never receive arbitrary client
 * writes: every upload goes through a server-issued presigned URL whose
 * key, content type and size were validated first.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client;
  readonly cfg: StorageCfg;
  private bucketEnsured = false;

  constructor(config: ConfigService<AppConfig, true>) {
    this.cfg = config.get('storage', { infer: true });
    this.client = new S3Client({
      endpoint: this.cfg.endpoint,
      region: this.cfg.region,
      forcePathStyle: true, // MinIO requires path-style; R2 tolerates it
      credentials: { accessKeyId: this.cfg.accessKey, secretAccessKey: this.cfg.secretKey },
    });
  }

  /** Dev bootstrap — create the bucket + anonymous-read policy once. */
  async ensureBucket() {
    if (this.bucketEnsured) return;
    this.bucketEnsured = true;
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: this.cfg.bucket }));
    } catch {
      // BucketAlreadyOwnedByYou / already exists — fine
    }
    try {
      await this.client.send(
        new PutBucketPolicyCommand({
          Bucket: this.cfg.bucket,
          Policy: JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Principal: '*',
                Action: 's3:GetObject',
                Resource: `arn:aws:s3:::${this.cfg.bucket}/*`,
              },
            ],
          }),
        }),
      );
    } catch (err) {
      this.logger.warn(`bucket policy not applied: ${(err as Error).message}`);
    }
  }

  /** Presigned PUT — the only path bytes take into the bucket. */
  async signUpload(key: string, contentType: string, byteSize: number) {
    await this.ensureBucket();
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: byteSize,
      }),
      { expiresIn: this.cfg.uploadUrlTtl },
    );
    return { url, key, headers: { 'Content-Type': contentType }, expiresIn: this.cfg.uploadUrlTtl };
  }

  // ── Multipart (resumable) uploads ─────────────────────────────────────────
  // S3 multipart: initiate once, presign each part, then complete with the
  // returned etags. A client that loses connectivity can re-sign the same
  // uploadId and resume from the next missing part instead of restarting.

  async createMultipart(key: string, contentType: string) {
    await this.ensureBucket();
    const res = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    return res.UploadId as string;
  }

  async signPart(key: string, uploadId: string, partNumber: number) {
    return getSignedUrl(
      this.client,
      new UploadPartCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn: this.cfg.uploadUrlTtl },
    );
  }

  /**
   * Uploaded parts + their etags — used when the client cannot read the
   * ETag response header (CORS-restricted deployments), so the server
   * resolves them at completion time.
   */
  async listParts(key: string, uploadId: string) {
    const out: { partNumber: number; etag: string }[] = [];
    let truncated = true;
    let marker: string | undefined;
    // Loop on IsTruncated — some S3 backends emit NextPartNumberMarker even
    // on a complete listing; keying on the marker alone can spin forever.
    while (truncated) {
      const res = await this.client.send(
        new ListPartsCommand({
          Bucket: this.cfg.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumberMarker: marker,
        }),
      );
      for (const p of res.Parts ?? []) {
        out.push({ partNumber: p.PartNumber!, etag: p.ETag! });
      }
      truncated = res.IsTruncated === true;
      marker = res.NextPartNumberMarker;
    }
    return out.sort((a, b) => a.partNumber - b.partNumber);
  }

  async completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]) {
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
        },
      }),
    );
  }

  async abortMultipart(key: string, uploadId: string) {
    await this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    ).catch(() => undefined);
  }

  /** Post-upload verification — object must exist with the claimed size. */
  async headObject(key: string) {
    const res = await this.client.send(
      new HeadObjectCommand({ Bucket: this.cfg.bucket, Key: key }),
    );
    return {
      byteSize: Number(res.ContentLength ?? 0),
      contentType: res.ContentType ?? '',
      etag: res.ETag ?? '',
    };
  }

  async putObject(key: string, body: Buffer, contentType: string) {
    await this.ensureBucket();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
    return this.publicUrl(key);
  }

  async getObjectBytes(key: string, maxBytes = 64 * 1024 * 1024): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }),
    );
    const stream = res.Body as AsyncIterable<Uint8Array> & NodeJS.ReadableStream;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new Error('object exceeds read cap');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  /** Public URL — CDN base in prod, direct MinIO path in dev. */
  publicUrl(key: string) {
    const base = this.cfg.publicUrl || `${this.cfg.endpoint}/${this.cfg.bucket}`;
    return `${base.replace(/\/$/, '')}/${key}`;
  }
}
