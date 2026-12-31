'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { api } from '../../../../lib/api';
import { ShortSlide, type Short } from '../../../../components/short-slide';

export default function ShortDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [short, setShort] = useState<Short | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.get<Short>(`/v1/shorts/${id}`).then((res) => {
      if (res.ok) setShort(res.data ?? null);
      else setError(res.error ?? 'Short not found');
    });
  }, [id]);

  if (error) {
    return <div className="shorts-root"><p className="short-dim">{error} — <Link href="/shorts">back to feed</Link></p></div>;
  }
  if (!short) return <div className="shorts-root"><p className="short-dim">Loading…</p></div>;

  return (
    <div className="shorts-root">
      <div className="shorts-rail">
        <div>
          <ShortSlide
            short={short}
            active
            onView={() => void api.post(`/v1/shorts/${short.id}/view`, {})}
          />
        </div>
      </div>
      <Link href="/shorts" className="shorts-new" aria-label="Back to feed" style={{ fontSize: 20 }}>←</Link>
    </div>
  );
}
