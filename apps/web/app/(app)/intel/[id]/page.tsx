'use client';

import { use } from 'react';
import { Button, CommentItem, LocationHeader, StatusIndicator, VerificationBadge } from '@our-intel/ui';
import { ScreenStub } from '../../../../components/screen-stub';

/** Intel detail — full report with confirm/evidence/comment actions. */
export default function IntelDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  return (
    <ScreenStub title="Report" purpose={`Full report view — ${id}. Confirm, evidence, comment, save.`}>
      <LocationHeader
        countryCode="NG"
        country="Nigeria"
        region="Lagos"
        locality="Alimosho"
        category={{ key: 'elections', label: 'Election' }}
      />
      <h2 className="oi-title" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-2)' }}>
        INEC suspends collation in Lagos after ballot-snatching report
      </h2>
      <p className="oi-meta">Adaeze O. · 12m ago</p>
      <div className="oi-row" style={{ margin: 'var(--oi-space-4) 0' }}>
        <VerificationBadge status="VERIFIED" />
        <StatusIndicator status="DEVELOPING" />
      </div>
      <p className="oi-body">
        Multiple eyewitness reports describe armed men seizing ballot boxes in Alimosho. Officials
        paused counting pending review. INEC has confirmed an incident report was filed at 14:20 WAT.
      </p>
      <div className="oi-row" style={{ margin: 'var(--oi-space-5) 0' }}>
        <Button>Confirm observation</Button>
        <Button variant="secondary" iconLeft="📎">Add evidence</Button>
        <Button variant="ghost">Save</Button>
      </div>
      <p className="oi-meta">48 confirmations · 214 comments · 3 updates</p>
      <div style={{ marginTop: 'var(--oi-space-5)' }}>
        <CommentItem
          comment={{
            id: 'c1',
            author: { name: 'Chidi N.', handle: 'chidi' },
            relativeTime: '8m ago',
            text: 'Confirmed — was at PU 12-04. Materials arrived 90 minutes late.',
          }}
        />
      </div>
    </ScreenStub>
  );
}
