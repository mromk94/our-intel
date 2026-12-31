'use client';

import { Avatar, Button, EmptyState, LocationPill, StatCard } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';

/** Own profile — identity, stats, tabs, edit + settings entry. */
export default function ProfilePage() {
  return (
    <ScreenStub title="Profile" purpose="Your public identity and report history.">
      <div className="oi-row" style={{ alignItems: 'center' }}>
        <Avatar name="Your Name" size={56} />
        <div className="oi-stack" style={{ flex: 1, gap: 2 }}>
          <span className="oi-card-title">Your Name</span>
          <span className="oi-meta">@you</span>
          <span>
            <LocationPill countryCode="NG" label="Lagos, Nigeria" />
          </span>
        </div>
        <Button variant="secondary" size="sm">Edit profile</Button>
      </div>
      <div className="oi-grid oi-grid--4" style={{ margin: 'var(--oi-space-6) 0' }}>
        <StatCard label="Reports" value="128" />
        <StatCard label="Followers" value="4.2k" />
        <StatCard label="Following" value="312" />
        <StatCard label="Verified" value="89%" />
      </div>
      <EmptyState
        icon="📄"
        title="No reports yet"
        body="Your published reports will appear here."
      />
    </ScreenStub>
  );
}
