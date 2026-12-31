'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../lib/api';
import { ShortSlide, type Short } from '../../../components/short-slide';

export default function ShortsPage() {
  const [shorts, setShorts] = useState<Short[]>([]);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const observer = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    void api.get<{ items: Short[] }>('/v1/shorts?limit=20').then((res) => {
      if (res.ok) setShorts(res.data?.items ?? []);
      else setError(res.error ?? 'Could not load shorts');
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
    container.querySelectorAll('.short-slide').forEach((el) => observer.current!.observe(el));
    return () => observer.current?.disconnect();
  }, [shorts.length]);

  const recordView = useCallback((id: string) => {
    void api.post(`/v1/shorts/${id}/view`, {});
  }, []);

  if (error) return <div className="shorts-root"><p className="short-dim">{error}</p></div>;
  if (shorts.length === 0) {
    return (
      <div className="shorts-root">
        <p className="short-dim">No shorts yet — <Link href="/shorts/new">publish the first one</Link>.</p>
      </div>
    );
  }

  return (
    <div className="shorts-root">
      <div className="shorts-rail" ref={containerRef}>
        {shorts.map((s, i) => (
          <div key={s.id} data-index={i}>
            <ShortSlide short={s} active={i === active} onView={() => recordView(s.id)} />
          </div>
        ))}
      </div>
      <Link href="/shorts/new" className="shorts-new" aria-label="New short">+</Link>
    </div>
  );
}
