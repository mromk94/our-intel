'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { EmptyState } from '@our-intel/ui';
import { api } from '../../../lib/api';
import { markExplored } from '../../../lib/learn';
import { useNetwork } from '../../../lib/net';
import { usePrefs } from '../../../lib/prefs';
import { ClipSlide, type Clip } from '../../../components/clip-slide';
import { IAlert, IClips } from '../../../components/icons';

export default function ClipsPage() {
  const [clips, setClips] = useState<Clip[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const prefs = usePrefs();
  const netState = useNetwork();
  // 'On Wi-Fi' reads as: not a constrained/metered link right now.
  const autoplay = prefs.feed.autoplay === 'always' ||
    (prefs.feed.autoplay === 'wifi' && !netState.constrained);
  const containerRef = useRef<HTMLDivElement>(null);
  const observer = useRef<IntersectionObserver | null>(null);
  // Cursor lives in a ref — appended pages must not reset the scroll position.
  const cursorRef = useRef<string | null>(null);
  const loadingMore = useRef(false);

  // Paged fetch — when the feed exhausts, the cursor resets and the rail
  // loops seamlessly back onto the newest clips (last → most recent).
  const loadMore = useCallback(async () => {
    if (loadingMore.current) return;
    loadingMore.current = true;
    const cur = cursorRef.current;
    const res = await api.get<{ items: Clip[]; nextCursor: string | null }>(
      `/v1/clips?limit=10${cur ? `&cursor=${encodeURIComponent(cur)}` : ''}`,
    );
    loadingMore.current = false;
    setLoading(false);
    if (!res.ok) {
      if (cur === null) setError(res.error ?? 'Could not load clips');
      return; // mid-feed failure keeps what already loaded
    }
    const items = res.data?.items ?? [];
    setClips((prev) => (prev.length === 0 ? items : [...prev, ...items]));
    cursorRef.current = res.data?.nextCursor ?? null;
  }, []);

  useEffect(() => {
    markExplored('clips');
    void loadMore();
  }, [loadMore]);

  // Prefetch as the viewer nears the tail of the loaded rail.
  useEffect(() => {
    if (clips.length > 0 && active >= clips.length - 3) void loadMore();
  }, [active, clips.length, loadMore]);

  // Track which slide is ~fully visible → autoplay that one.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    observer.current?.disconnect();
    observer.current = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio > 0.6) {
            setActive(Number((e.target as HTMLElement).dataset.index));
          }
        }
      },
      { root: container, threshold: [0.6] },
    );
    container.querySelectorAll('.clip-slide').forEach((el) => observer.current!.observe(el));
    return () => observer.current?.disconnect();
  }, [clips.length]);

  const recordView = useCallback((id: string) => {
    void api.post(`/v1/clips/${id}/view`, {});
  }, []);

  const brand = (
    <Link href="/" className="clips-brand" aria-label="Our Intel — home">
      Our Intel <span>Clips</span>
    </Link>
  );

  if (loading) {
    return (
      <div className="clips-root">
        {brand}
        <p className="clip-dim">Loading clips…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="clips-root">
        {brand}
        <div className="clips-state">
          <EmptyState
            icon={<IAlert size={30} />}
            title="Clips unavailable"
            body={error}
            action={{ label: 'Retry', onPress: () => location.reload() }}
          />
        </div>
      </div>
    );
  }
  if (clips.length === 0) {
    return (
      <div className="clips-root">
        {brand}
        <div className="clips-state">
          <EmptyState
            icon={<IClips size={30} />}
            title="No clips yet"
            body="Short field clips from correspondents will play here."
            action={{ label: 'Publish the first clip', onPress: () => { location.href = '/clips/new'; } }}
          />
        </div>
        <Link href="/clips/new" className="clips-new" aria-label="New clip">+</Link>
      </div>
    );
  }

  return (
    <div className="clips-root">
      {brand}
      <div className="clips-rail" ref={containerRef}>
        {clips.map((s, i) => (
          <div key={`${s.id}-${i}`} data-index={i}>
            <ClipSlide clip={s} active={i === active} autoplay={autoplay} onView={() => recordView(s.id)} />
          </div>
        ))}
      </div>
      <Link href="/clips/new" className="clips-new" aria-label="New clip">+</Link>
    </div>
  );
}
