export type MediaKind = 'image' | 'video' | 'audio';
export interface MediaItem {
  url: string;
  thumbnailUrl?: string;
  kind: MediaKind;
  alt?: string;
  /** Video/audio duration in seconds — rendered as a badge. */
  durationSec?: number;
}

function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface MediaPreviewProps {
  item: MediaItem;
  aspectRatio?: string;
  onPress?: () => void;
}

/** Single media tile: image, video (thumbnail + play affordance + duration). */
export function MediaPreview({ item, aspectRatio = '16/9', onPress }: MediaPreviewProps) {
  return (
    <div
      className={`oi-media${onPress ? ' oi-card--interactive' : ''}`}
      style={{ aspectRatio }}
      role={onPress ? 'button' : undefined}
      tabIndex={onPress ? 0 : undefined}
      onClick={onPress}
      onKeyDown={onPress ? (e) => (e.key === 'Enter' || e.key === ' ') && onPress() : undefined}
    >
      {item.kind === 'video' ? (
        <>
          <img src={item.thumbnailUrl ?? item.url} alt={item.alt ?? 'Video preview'} loading="lazy" />
          <span className="oi-media__play" aria-hidden="true">
            <svg width="44" height="44" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="12" r="11" fill="rgba(4,8,14,0.6)" />
              <path d="M10 8.5v7l6-3.5z" />
            </svg>
          </span>
        </>
      ) : item.kind === 'audio' ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', fontSize: 28 }} aria-hidden="true">
          🎙
        </div>
      ) : (
        <img src={item.thumbnailUrl ?? item.url} alt={item.alt ?? ''} loading="lazy" />
      )}
      {typeof item.durationSec === 'number' && (
        <span className="oi-media__badge">{fmtDuration(item.durationSec)}</span>
      )}
    </div>
  );
}

/** Multi-image gallery: 1 → full width, 2 → split, 3 → feature+stack, 4+ → 2×2 with "+N" overflow. */
export function ImageGallery({ items, onPressItem }: { items: MediaItem[]; onPressItem?: (index: number) => void }) {
  const shown = items.slice(0, 4);
  const overflow = items.length - shown.length;
  const variant = `oi-gallery--${Math.min(shown.length, 4) as 1 | 2 | 3 | 4}`;
  return (
    <div className={`oi-gallery ${variant}`}>
      {shown.map((item, i) => (
        <div key={item.url} className="oi-gallery__item oi-media"
          role={onPressItem ? 'button' : undefined}
          tabIndex={onPressItem ? 0 : undefined}
          onClick={() => onPressItem?.(i)}
          style={{ position: 'relative' }}
        >
          <img src={item.thumbnailUrl ?? item.url} alt={item.alt ?? ''} loading="lazy" />
          {i === 3 && overflow > 0 && (
            <span className="oi-media__play" aria-label={`${overflow} more images`}>
              <strong style={{ fontSize: 20, color: '#f4f7fb' }}>+{overflow}</strong>
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** Video preview tile (thumbnail + play + duration) — feeds and detail views. */
export function VideoPreview(props: MediaPreviewProps) {
  return <MediaPreview {...props} item={{ ...props.item, kind: 'video' }} />;
}
