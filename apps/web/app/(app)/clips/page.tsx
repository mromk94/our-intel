'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../lib/api';
import { markExplored } from '../../../lib/learn';
import { useNetwork } from '../../../lib/net';
import { usePrefs } from '../../../lib/prefs';
import { ClipSlide, type Clip } from '../../../components/clip-slide';

export default function ClipsPage() {
  const [clips, setClips] = useState<Clip[]>([]);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const prefs = usePrefs();
  const netState = useNetwork();
  // 'On Wi-Fi' reads as: not a constrained/metered link right now.
  const autoplay = prefs.feed.autoplay === 'always' ||
    (prefs.feed.autoplay === 'wifi' && !netState.constrained);
  const containerRef = useRef<HTMLDivElement>(null);
  const observer = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    markExplored('clips');

    void api.get<{ items: Clip[] }>('/v1/clips?limit=20').then((res) => {
      if (res.ok) setClips(res.data?.items ?? []);
      else setError(res.error ?? 'Could not load clips');
    });
  }, []);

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

  if (error) return <div className="clips-root"><p className="clip-dim">{error}</p></div>;
  if (clips.length === 0) {
    return (
      <div className="clips-root">
        <p className="clip-dim">No clips yet — <Link href="/clips/new">publish the first one</Link>.</p>
      </div>
    );
  }

  return (
    <div className="clips-root">
      <div className="clips-rail" ref={containerRef}>
        {clips.map((s, i) => (
          <div key={s.id} data-index={i}>
            <ClipSlide clip={s} active={i === active} autoplay={autoplay} onView={() => recordView(s.id)} />
          </div>
        ))}
      </div>
      <Link href="/clips/new" className="clips-new" aria-label="New clip">+</Link>
    </div>
  );
}
