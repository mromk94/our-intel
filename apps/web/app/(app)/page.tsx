'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { EmptyState, FilterChip, IconButton, IntelCard } from '@our-intel/ui';
import { ScreenStub } from '../../components/screen-stub';

/** Home feed — Following / Local / Global segments. */
export default function HomePage() {
  const [segment, setSegment] = useState<'following' | 'local' | 'global'>('local');
  const router = useRouter();

  return (
    <ScreenStub
      title="Home"
      purpose="Your intelligence feed — following, local and global reports."
      actions={
        <>
          <IconButton label="Search" onClick={() => router.push('/search')}>🔎</IconButton>
          <IconButton label="Notifications" onClick={() => router.push('/notifications')}>🔔</IconButton>
        </>
      }
    >
      <div className="oi-row">
        {(['following', 'local', 'global'] as const).map((s) => (
          <FilterChip key={s} active={segment === s} onClick={() => setSegment(s)}>
            {s[0].toUpperCase() + s.slice(1)}
          </FilterChip>
        ))}
      </div>

      {segment === 'following' ? (
        <EmptyState
          icon="👥"
          title="No reports from people you follow"
          body="Follow correspondents and locations to build your feed."
          action={{ label: 'Browse global feed', onPress: () => setSegment('global') }}
        />
      ) : (
        <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
          <IntelCard
            intel={{
              id: 'demo-0',
              countryCode: 'NG',
              country: 'Nigeria',
              region: 'Lagos',
              category: { key: 'elections', label: 'Election' },
              author: { username: 'adaeze_field', displayName: 'Adaeze O.' },
              relativeTime: '12m ago',
              title: 'INEC suspends collation in Lagos after ballot-snatching report',
              description:
                'Multiple eyewitness reports describe armed men seizing ballot boxes in Alimosho.',
              verificationStatus: 'VERIFIED',
              incidentStatus: 'DEVELOPING',
              stats: { confirmations: 48, updates: 3, comments: 214, reactions: 902 },
            }}
            onPress={(id) => router.push(`/intel/${id}`)}
          />
          <IntelCard
            intel={{
              id: 'demo-1',
              countryCode: 'BR',
              country: 'Brazil',
              region: 'São Paulo',
              category: { key: 'traffic', label: 'Traffic' },
              author: null,
              relativeTime: '1h ago',
              description: 'Metro line 4 halted between Luz and República — crowds building at platforms.',
              verificationStatus: 'CORROBORATED',
              stats: { confirmations: 6, updates: 0, comments: 12, reactions: 30 },
            }}
            onPress={(id) => router.push(`/intel/${id}`)}
          />
        </div>
      )}
    </ScreenStub>
  );
}
