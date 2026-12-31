'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { api } from '../../../../lib/api';
import { ClipSlide, type Clip } from '../../../../components/clip-slide';

export default function ClipDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [clip, setClip] = useState<Clip | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.get<Clip>(`/v1/clips/${id}`).then((res) => {
      if (res.ok) setClip(res.data ?? null);
      else setError(res.error ?? 'Clip not found');
    });
  }, [id]);

  if (error) {
    return <div className="clips-root"><p className="clip-dim">{error} — <Link href="/clips">back to feed</Link></p></div>;
  }
  if (!clip) return <div className="clips-root"><p className="clip-dim">Loading…</p></div>;

  return (
    <div className="clips-root">
      <div className="clips-rail">
        <div>
          <ClipSlide
            clip={clip}
            active
            onView={() => void api.post(`/v1/clips/${clip.id}/view`, {})}
          />
        </div>
      </div>
      <Link href="/clips" className="clips-new" aria-label="Back to feed" style={{ fontSize: 20 }}>←</Link>
    </div>
  );
}
