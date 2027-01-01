import { MediaKind } from '@prisma/client';

/**
 * Media upload policy — pure functions, independently testable.
 * Two layers of defense:
 *   1. signUpload: claimed contentType + byteSize validated before a
 *      presigned URL is ever issued.
 *   2. worker: magic-byte sniffing on the stored object — executables and
 *      type mismatches are rejected and the media row is failed.
 */

const ALLOWED_MIME: Record<Exclude<MediaKind, 'DOCUMENT'>, readonly string[]> = {
  IMAGE: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'],
  VIDEO: ['video/mp4', 'video/quicktime', 'video/webm'],
  AUDIO: ['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/webm'],
};

/** Extensions + content types that may never ride the media pipeline. */
const FORBIDDEN_MIME_FRAGMENTS = [
  'executable', 'x-msdownload', 'x-msdos', 'x-sh', 'x-bat', 'x-csh',
  'javascript', 'ecmascript', 'x-php', 'x-python', 'x-elf', 'x-mach',
  'application/octet-stream', 'x-dosexec', 'vnd.microsoft.portable-executable',
];

/** Canonical extension per accepted upload mime — shared by media + evidence signing. */
export const MEDIA_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/heic': 'heic', 'image/heif': 'heif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
  'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'weba',
};

export interface UploadPolicyInput {
  kind: MediaKind;
  contentType: string;
  byteSize: number;
}

export interface UploadPolicyResult {
  ok: boolean;
  reason?: string;
}

export function validateUploadRequest(
  input: UploadPolicyInput,
  caps: { image: number; video: number; audio: number },
): UploadPolicyResult {
  if (input.kind === 'DOCUMENT') {
    return { ok: false, reason: 'Documents are not accepted as report media' };
  }
  const mime = (input.contentType || '').toLowerCase().trim();
  if (!mime || mime.includes('..')) {
    return { ok: false, reason: 'A concrete content type is required' };
  }
  if (FORBIDDEN_MIME_FRAGMENTS.some((f) => mime.includes(f))) {
    return { ok: false, reason: `Content type '${mime}' is not permitted as media` };
  }
  const allowed = ALLOWED_MIME[input.kind as Exclude<MediaKind, 'DOCUMENT'>];
  if (!allowed?.includes(mime)) {
    return { ok: false, reason: `Content type '${mime}' is not a supported ${input.kind.toLowerCase()} format` };
  }
  const cap = caps[input.kind.toLowerCase() as keyof typeof caps];
  if (!Number.isFinite(input.byteSize) || input.byteSize <= 0) {
    return { ok: false, reason: 'byteSize must be a positive integer' };
  }
  if (input.byteSize > cap) {
    return { ok: false, reason: `File exceeds the ${input.kind.toLowerCase()} size limit` };
  }
  return { ok: true };
}

/** Magic-byte signatures → detected mime. Worker-side integrity check. */
const SIGNATURES: Array<{ mime: string; bytes: number[]; offset?: number }> = [
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { mime: 'image/webp', bytes: [0x57, 0x45, 0x42, 0x50], offset: 8 },
  { mime: 'video/mp4', bytes: [0x66, 0x74, 0x79, 0x70], offset: 4 },
  { mime: 'video/quicktime', bytes: [0x66, 0x74, 0x79, 0x70, 0x71, 0x74], offset: 4 },
  { mime: 'audio/mpeg', bytes: [0x49, 0x44, 0x33] }, // ID3
  { mime: 'audio/mpeg', bytes: [0xff, 0xfb] },
  { mime: 'audio/mpeg', bytes: [0xff, 0xf3] },
  { mime: 'audio/mpeg', bytes: [0xff, 0xf2] },
  { mime: 'audio/wav', bytes: [0x57, 0x41, 0x56, 0x45], offset: 8 }, // WAVE after RIFF
  { mime: 'audio/ogg', bytes: [0x4f, 0x67, 0x67, 0x53] }, // OggS
];

/** Executable/dangerous signatures — instant rejection regardless of claim. */
const FORBIDDEN_SIGNATURES: Array<{ name: string; bytes: number[]; offset?: number }> = [
  { name: 'PE/EXE', bytes: [0x4d, 0x5a] }, // MZ
  { name: 'ELF', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { name: 'Mach-O', bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { name: 'Mach-O', bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { name: 'Mach-O', bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { name: 'Mach-O', bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { name: 'script-shebang', bytes: [0x23, 0x21, 0x2f] }, // #!/
];

function matches(buf: Buffer, sig: { bytes: number[]; offset?: number }) {
  const off = sig.offset ?? 0;
  if (buf.length < off + sig.bytes.length) return false;
  return sig.bytes.every((b, i) => buf[off + i] === b);
}

export interface SniffResult {
  /** Detected mime, or null when no known signature matched. */
  detected: string | null;
  /** Set when a forbidden (executable) signature was found. */
  forbidden: string | null;
}

export function sniffMagicBytes(head: Buffer): SniffResult {
  for (const f of FORBIDDEN_SIGNATURES) {
    if (matches(head, f)) return { detected: null, forbidden: f.name };
  }
  for (const s of SIGNATURES) {
    if (matches(head, s)) return { detected: s.mime, forbidden: null };
  }
  return { detected: null, forbidden: null };
}

/** Does the sniffed mime satisfy the kind + claimed type? */
export function sniffMatchesClaim(
  detected: string | null,
  kind: MediaKind,
  claimed: string,
): boolean {
  if (!detected) return false;
  if (detected === claimed) return true;
  // webp/gif/heic and quicktime/mp4 families are loose by nature
  const equivalent: Record<string, string[]> = {
    'image/webp': ['image/webp'],
    'video/mp4': ['video/mp4', 'video/quicktime', 'audio/mp4', 'video/webm'],
    'video/quicktime': ['video/mp4', 'video/quicktime'],
    'audio/mpeg': ['audio/mpeg'],
    'audio/wav': ['audio/wav', 'audio/x-wav'],
    'audio/ogg': ['audio/ogg', 'audio/webm'],
  };
  return equivalent[detected]?.includes(claimed) ?? false;
}
