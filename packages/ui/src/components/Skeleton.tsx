import type { CSSProperties } from 'react';

export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  circle?: boolean;
  style?: CSSProperties;
}

/** Shimmer placeholder — matches the content it masks, never a spinner. */
export function Skeleton({ width = '100%', height = 16, circle, style }: SkeletonProps) {
  return (
    <span
      className="oi-skeleton"
      aria-hidden="true"
      style={{
        display: 'block',
        width,
        height,
        borderRadius: circle ? '50%' : undefined,
        ...style,
      }}
    />
  );
}

/** Card-shaped skeleton matching IntelCard's silhouette. */
export function SkeletonCard() {
  return (
    <div className="oi-card" style={{ padding: '14px 16px', display: 'grid', gap: 10 }}>
      <Skeleton width="55%" height={14} />
      <Skeleton width="30%" height={12} />
      <Skeleton height={16} />
      <Skeleton width="85%" height={16} />
      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton width={90} height={24} />
        <Skeleton width={90} height={24} />
      </div>
    </div>
  );
}
