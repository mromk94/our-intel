import { api } from './api';

/**
 * Media upload engine (Prompt 11).
 *
 * - **Pre-upload compression** — images above the byte/pixel budget are
 *   re-encoded client-side (canvas → WebP, alpha-preserving) before a
 *   single byte leaves the device. Re-encode also strips EXIF at the
 *   source, matching the server derivative policy.
 * - **Small files** (< 8 MiB) — one presigned PUT with progress + retry.
 * - **Large files** — S3 multipart via `/media/sign-multipart`: 8 MiB
 *   parts, per-part retry, resumable (part URLs can be re-signed from the
 *   server for an in-flight session), cancellable via the abort endpoint.
 */

export type MediaKind = 'IMAGE' | 'VIDEO' | 'AUDIO';

export interface UploadHandle {
  promise: Promise<{ ok: boolean; mediaId?: string; error?: string; cancelled?: boolean }>;
  cancel: () => void;
}

const MULTIPART_THRESHOLD = 8 * 1024 * 1024;
const PART_SIZE = 8 * 1024 * 1024;
const PART_RETRIES = 2;
const PUT_RETRIES = 2;

// ── Client-side image optimisation ─────────────────────────────────────────

const IMAGE_OPTIMIZE_BYTES = 800 * 1024; // below this, re-encode rarely pays
const MAX_DIMENSION = 2560;

export async function optimizeImage(
  file: File,
): Promise<{ blob: Blob; contentType: string; optimized: boolean }> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < IMAGE_OPTIMIZE_BYTES) {
    return { blob: file, contentType: file.type, optimized: false };
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: file, contentType: file.type, optimized: false };
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.84),
    );
    if (!blob || blob.size >= file.size) {
      return { blob: file, contentType: file.type, optimized: false };
    }
    return { blob, contentType: 'image/webp', optimized: true };
  } catch {
    return { blob: file, contentType: file.type, optimized: false };
  }
}

// ── XHR primitive — progress + abort + ETag capture ────────────────────────

interface XhrOutcome {
  ok: boolean;
  status: number;
  etag?: string;
  cancelled: boolean;
}

function xhrPut(
  url: string,
  body: Blob,
  headers: Record<string, string>,
  onProgress: (loaded: number, total: number) => void,
  register: (xhr: XMLHttpRequest) => void,
): Promise<XhrOutcome> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    register(xhr);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onload = () =>
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        etag: xhr.getResponseHeader('ETag') ?? undefined,
        cancelled: false,
      });
    xhr.onerror = () => resolve({ ok: false, status: xhr.status, cancelled: false });
    xhr.onabort = () => resolve({ ok: false, status: 0, cancelled: true });
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.send(body);
  });
}

/**
 * Single presigned PUT — used by evidence uploads, which don't need the
 * report-scoped multipart session machinery.
 */
export async function putSignedBlob(
  url: string,
  headers: Record<string, string>,
  body: Blob,
): Promise<{ ok: boolean }> {
  try {
    const res = await fetch(url, { method: 'PUT', headers, body });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

/** SHA-256 hex of a blob — provenance/duplicate detection on the server. */
export async function sha256Hex(body: Blob): Promise<string> {
  const buf = await body.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── Public entry point ─────────────────────────────────────────────────────

export function uploadMedia(
  reportId: string,
  kind: MediaKind,
  file: Blob,
  contentType: string,
  onProgress: (pct: number) => void,
): UploadHandle {
  let currentXhr: XMLHttpRequest | null = null;
  let cancelled = false;
  let multipartAbort: { mediaId: string } | null = null;
  const register = (xhr: XMLHttpRequest) => {
    currentXhr = xhr;
  };

  const cancel = () => {
    cancelled = true;
    currentXhr?.abort();
    if (multipartAbort) {
      void api.post(`/v1/intel/${reportId}/media/${multipartAbort.mediaId}/multipart/abort`);
    }
  };

  const promise = (async (): Promise<{ ok: boolean; mediaId?: string; error?: string; cancelled?: boolean }> => {
    if (file.size >= MULTIPART_THRESHOLD) {
      return uploadMultipart();
    }
    return uploadSingle();
  })();

  async function uploadSingle() {
    const sign = await api.post<{ mediaId: string; url: string; headers: Record<string, string> }>(
      `/v1/intel/${reportId}/media/sign`,
      { kind, contentType, byteSize: file.size },
    );
    if (!sign.ok || !sign.data) return { ok: false, error: sign.error };
    const { mediaId } = sign.data;

    for (let attempt = 0; attempt <= PUT_RETRIES; attempt++) {
      if (cancelled) return { ok: false, cancelled: true };
      const res = await xhrPut(
        sign.data.url, file, sign.data.headers ?? {},
        (loaded, total) => onProgress(Math.round((loaded / total) * 100)),
        register,
      );
      if (res.cancelled) return { ok: false, cancelled: true };
      if (res.ok) {
        const done = await api.post(`/v1/intel/${reportId}/media/${mediaId}/complete`);
        return done.ok ? { ok: true, mediaId } : { ok: false, error: done.error };
      }
      // 4xx from storage is permanent — don't burn retries on it.
      if (res.status >= 400 && res.status < 500) break;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
    return { ok: false, error: 'Upload failed' };
  }

  async function uploadMultipart() {
    const sign = await api.post<{
      mediaId: string; uploadId: string; partSize: number;
      partUrls: { part: number; url: string }[];
    }>('/v1/intel/' + reportId + '/media/sign-multipart', {
      kind, contentType, byteSize: file.size, partSize: PART_SIZE,
    });
    if (!sign.ok || !sign.data) return { ok: false, error: sign.error };
    const { mediaId, partUrls } = sign.data;
    multipartAbort = { mediaId };

    const urls = new Map(partUrls.map((p) => [p.part, p.url]));
    const etags: { partNumber: number; etag: string }[] = [];
    let uploaded = 0;

    for (const { part } of partUrls) {
      const start = (part - 1) * sign.data.partSize;
      const chunk = file.slice(start, start + sign.data.partSize);
      let etag: string | undefined;
      let partOk = false;
      let resigned = false;

      for (let attempt = 0; attempt <= PART_RETRIES; attempt++) {
        if (cancelled) return { ok: false, cancelled: true };
        const res = await xhrPut(
          urls.get(part)!, chunk, {},
          (loaded) => onProgress(Math.round(((uploaded + loaded) / file.size) * 100)),
          register,
        );
        if (res.cancelled) return { ok: false, cancelled: true };
        if (res.ok) {
          etag = res.etag;
          partOk = true;
          break;
        }
        // URL may have expired mid-upload — re-sign remaining parts once.
        if (!resigned) {
          const rs = await api.post<{ partUrls: { part: number; url: string }[] }>(
            `/v1/intel/${reportId}/media/${mediaId}/multipart/sign-parts`,
            { parts: [part] },
          );
          if (rs.ok && rs.data?.partUrls[0]) {
            urls.set(part, rs.data.partUrls[0].url);
            resigned = true;
          }
        }
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
      if (cancelled) return { ok: false, cancelled: true };
      if (!partOk) {
        // Part never landed — bail; the session stays abortable/resumable.
        return { ok: false, error: `Part ${part} failed to upload` };
      }
      uploaded += chunk.size;
      if (etag) etags.push({ partNumber: part, etag });
    }

    const done = await api.post(
      `/v1/intel/${reportId}/media/${mediaId}/multipart/complete`,
      // Missing etags (CORS) are fine — the server lists them.
      { partNumbers: etags.map((e) => e.partNumber), etags: etags.map((e) => e.etag) },
    );
    multipartAbort = null;
    return done.ok ? { ok: true, mediaId } : { ok: false, error: done.error };
  }

  return { promise, cancel };
}
