/**
 * Responsive media delivery (Prompt 11).
 *
 * Media rows carry a `renditions` ladder produced by media-worker —
 * images get a WebP ladder (tiny → hires) plus AVIF mirrors; video gets
 * 240p/360p/720p h264 renditions + a poster. These helpers pick the
 * smallest adequate variant so a thumbnail slot never downloads hi-res,
 * and negotiate AVIF via <picture> where the browser supports it.
 */
import type { CSSProperties } from 'react';

export interface MediaRendition {
  label: string;
  url: string;
  width: number;
  height: number;
  format?: string;
  bytes?: number;
  sha256?: string;
  bitrateKbps?: number;
}

export interface RenditionMedia {
  url: string;
  thumbnailUrl?: string | null;
  renditions?: MediaRendition[] | null;
}

const ladder = (media: RenditionMedia, format: string) =>
  (media.renditions ?? [])
    .filter((r) => r.format === format && r.width > 0)
    .sort((a, b) => a.width - b.width);

const srcSet = (rs: MediaRendition[]) => rs.map((r) => `${r.url} ${r.width}w`).join(', ');

const byLabel = (media: RenditionMedia, labels: string[]) => {
  for (const l of labels) {
    const hit = (media.renditions ?? []).find((r) => r.label === l);
    if (hit) return hit.url;
  }
  return null;
};

/**
 * <picture> image — `prefer` names the ideal labels for the slot; the
 * srcSet still spans the whole ladder so DPR/sizes can pull a larger
 * variant. Falls back to thumbnailUrl → original for legacy media.
 */
export function VariantImg({
  media,
  prefer,
  sizes,
  alt = '',
  style,
  className,
}: {
  media: RenditionMedia;
  prefer: string[];
  sizes: string;
  alt?: string;
  style?: CSSProperties;
  className?: string;
}) {
  const avif = ladder(media, 'avif');
  const webp = ladder(media, 'webp');
  const src =
    byLabel(media, prefer) ?? media.thumbnailUrl ?? webp[0]?.url ?? media.url;

  return (
    <picture>
      {avif.length > 0 && (
        <source type="image/avif" srcSet={srcSet(avif)} sizes={sizes} />
      )}
      {webp.length > 0 && (
        <source type="image/webp" srcSet={srcSet(webp)} sizes={sizes} />
      )}
      <img src={src} alt={alt} loading="lazy" style={style} className={className} />
    </picture>
  );
}

/**
 * Adaptive video source — constrained links get the smallest rendition;
 * high-DPR/detail views get the middle of the ladder; the original file
 * is the fallback when no renditions exist yet.
 */
export function pickVideoSrc(
  media: RenditionMedia,
  opts?: { constrained?: boolean; quality?: 'low' | 'standard' | 'high' },
): string {
  const rs = (media.renditions ?? [])
    .filter((r) => r.height > 0 && r.label.endsWith('p'))
    .sort((a, b) => a.height - b.height);
  if (rs.length === 0) return media.url;
  const want = opts?.constrained || opts?.quality === 'low'
    ? rs[0]
    : opts?.quality === 'high'
      ? rs[rs.length - 1]
      : rs.find((r) => r.height >= 360) ?? rs[rs.length - 1];
  return want.url;
}
