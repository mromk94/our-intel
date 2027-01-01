# Media Intelligence Pipeline (Prompt 11)

Compression, variants, upload resilience, integrity and caching for
images and video. Delivered 2027-01-01; benchmarks measured live on the
dev stack (sharp 0.33.5, ffmpeg, MinIO).

## Image processing

`services/media-worker` re-encodes every image through sharp with
`.rotate()` (EXIF orientation baked into pixels) and **no metadata** —
public derivatives never carry GPS/camera/timestamp EXIF. The original
object is never touched or republished; it remains the evidence file.

### Variant ladder

| Label | Max width | Format | Quality | Purpose |
|---|---|---|---|---|
| `tiny` | 32 | JPEG (WebP if alpha) | 62 | Blur-up placeholder |
| `thumb` | 320 | WebP | 76 | Feed thumbnails |
| `standard` | 1280 | WebP | 78 | Detail view |
| `hires` | 2560 | WebP | 80 | Zoom / large screens |
| `standard_avif` | 1280 | AVIF (effort 4) | 50 | Same slot, smaller |
| `hires_avif` | 2560 | AVIF | 48 | Same slot, smaller |

Rules: never upscale (variants wider than the source are skipped);
JPEG is only used for `tiny` and only when the source has no alpha —
WebP carries alpha safely; PNG sources keep transparency in WebP/AVIF.
AVIF failures degrade gracefully (ladder continues without them).

Each derivative lands as its own object key
(`<mediaId>.<label>.<ext>`) and is recorded in `intel_media.renditions`
with `{label, url, width, height, format, bytes, sha256}`.

### Responsive selection (web)

`components/media.tsx` → `VariantImg` renders `<picture>` with AVIF +
WebP srcSets and a fallback src, so the browser negotiates format and
picks the smallest adequate width for the slot × DPR:

- feed gallery: prefers `thumb` (`tiny` when constrained), `sizes="42vw/220px"`
- intel detail: prefers `standard`, `sizes="92vw/640px"`
- `pickVideoSrc` chooses 240p (constrained) / 360p+ / 720p

## Video processing

ffmpeg ladder (no upscaling, graceful when ffmpeg absent):

| Label | Height | Target bitrate | Codec |
|---|---|---|---|
| `240p` | 240 | 350 kbps | h264/aac, +faststart |
| `360p` | 360 | 600 kbps | h264/aac |
| `720p` | 720 | 1800 kbps | h264/aac |

Plus a 480px JPEG poster (`thumbnailUrl`). The 60s Clips cap is enforced
on the effective (post-trim) duration. Renditions carry `bitrateKbps`,
`bytes`, `sha256` — clients pick by link quality (mobile does this
already: constrained/lite → lowest; else ≤720p).

## Upload optimization

- **Client-side compression** — `lib/upload.ts optimizeImage`: images
  >800KB or >2560px are canvas-resized and re-encoded to WebP q84 before
  upload (skips GIF; keeps original when re-encode isn't smaller).
  Also strips EXIF at source.
- **Direct uploads** — presigned PUT, no bytes through the API.
- **Resumable multipart** — `POST /media/sign-multipart` (partSize 5–64
  MiB) → per-part presigned PUTs → `multipart/sign-parts` re-signs
  expired/missing parts mid-upload → `multipart/complete` with etags
  (server falls back to `ListParts` when CORS hides ETag headers) →
  `multipart/abort` on cancel. Session state lives on
  `intel_media.upload_meta`, cleared on complete/abort.
- Web composer: files ≥ 8 MiB take the multipart path automatically;
  per-part retry ×2 + re-sign ×1; single-shot PUT retries ×2 (4xx
  permanent — never retried); progress bar + ✕ cancel on every item.

## Evidence integrity

- Magic-byte sniff on download; forbidden signatures (PE/ELF/Mach-O/
  shebang) and claimed/detected mime mismatches → `FAILED`, object kept
  for audit, never served.
- SHA-256 of the **original** on the row (`intel_media.sha256`, also
  client-declarable at sign time); SHA-256 of **every derivative** in
  `renditions[].sha256`.
- `intel_media.processing_meta` records pipeline version, processedAt,
  sharp/ffmpeg availability, `originalPreserved: true`,
  `exifPolicy: 'derivatives-stripped'`.
- Originals retained per evidence policy — derivatives are disposable
  and regenerable from the original.

## Metadata policy

| Layer | Policy |
|---|---|
| Original | Untouched; restricted provenance retained for staff/audit |
| Public derivatives | All EXIF/metadata stripped at encode |
| Client pre-upload | Canvas re-encode strips EXIF before bytes leave the device |
| Presentation | Never presented as proof of authenticity |

## Caching

- Derivative PUTs carry `Cache-Control: public, max-age=31536000,
  immutable` — keys are content-addressed so they never need
  invalidation; deletion invalidates.
- Delivery goes through `S3_PUBLIC_URL` — point it at a CDN fronting the
  bucket in prod; keys are stable so CDN + browser HTTP cache both work.
- App-level: feed/detail JSON responses carry the rendition ladder so
  clients never probe multiple URLs; mobile bounds decode cost via
  `cacheWidth` on thumbnails.

## Benchmarks (measured)

Source: 4000×3000 synthetic-noise JPEG q95 (8.84 MB). Noise compresses
differently from photos — treat AVIF savings as optimistic; WebP ~2–4×.

| Variant | Size | Encode |
|---|---|---|
| tiny 32px JPEG | 0.3 KB | 192 ms |
| thumb 320px WebP | 0.3 KB | 202 ms |
| standard 1280px WebP | 160 KB | 656 ms |
| hires 2560px WebP | 1.45 MB | 2.0 s |
| standard AVIF | 31 KB | 4.8 s |
| hires AVIF | 853 KB | 19 s |

Video: 8s 1080p h264 source (6.4 MB → ~800 kbps):

| Rendition | Size | Effective bitrate |
|---|---|---|
| 240p | 96 KB | ~96 kbps |
| 360p | 171 KB | ~171 kbps |
| 720p | 665 KB | ~665 kbps |

End-to-end verified live: JPEG → 4 variants + hashes + processingMeta in
~5 s; mp4 → poster + 3 renditions READY; multipart 2-part 11 MB upload →
server-resolved etags → PROCESSING; fake-mime upload → FAILED at the
integrity gate.
