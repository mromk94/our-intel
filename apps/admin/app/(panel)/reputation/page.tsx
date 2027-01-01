'use client';

import { useState } from 'react';
import { RepAnalytics, RepAudit, RepOverview, RepTransactions } from '../../../components/rep/read';
import {
  RepBadges, RepCampaigns, RepChampions, RepHeritage,
  RepLeaderboards, RepRanks, RepRules, RepVisibility,
} from '../../../components/rep/config';
import { RepAppeals, RepIntegrity } from '../../../components/rep/review';

const SECTIONS = [
  { key: 'overview', label: 'Overview', C: RepOverview },
  { key: 'rules', label: 'Reward rules', C: RepRules },
  { key: 'transactions', label: 'Point transactions', C: RepTransactions },
  { key: 'ranks', label: 'Rank configuration', C: RepRanks },
  { key: 'badges', label: 'Badge management', C: RepBadges },
  { key: 'champions', label: 'Community champions', C: RepChampions },
  { key: 'leaderboards', label: 'Leaderboards', C: RepLeaderboards },
  { key: 'campaigns', label: 'Civic campaigns', C: RepCampaigns },
  { key: 'heritage', label: 'Heritage programmes', C: RepHeritage },
  { key: 'integrity', label: 'Fraud & integrity', C: RepIntegrity },
  { key: 'appeals', label: 'Reputation appeals', C: RepAppeals },
  { key: 'analytics', label: 'Analytics', C: RepAnalytics },
  { key: 'audit', label: 'Audit history', C: RepAudit },
] as const;

type SectionKey = (typeof SECTIONS)[number]['key'];

export default function ReputationPage() {
  const [active, setActive] = useState<SectionKey>('overview');
  const Sec = SECTIONS.find((s) => s.key === active)!.C;
  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: '200px 1fr', alignItems: 'start' }}>
      <nav className="oi-card" style={{ padding: 8, display: 'grid', gap: 2, position: 'sticky', top: 16 }}>
        <p className="oi-caption oi-text-tertiary" style={{ margin: '6px 10px 8px', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          Civic reputation
        </p>
        {SECTIONS.map((s) => (
          <button
            key={s.key}
            onClick={() => setActive(s.key)}
            style={{
              textAlign: 'left', padding: '7px 10px', borderRadius: 'var(--oi-radius-sm)',
              border: 'none', cursor: 'pointer', fontSize: 13,
              background: active === s.key ? 'var(--oi-bg-tertiary)' : 'transparent',
              color: active === s.key ? 'var(--oi-text-primary)' : 'var(--oi-text-secondary)',
              fontWeight: active === s.key ? 600 : 400,
            }}
          >
            {s.label}
          </button>
        ))}
      </nav>
      <div>
        <h1 style={{ fontSize: 20, margin: '0 0 14px' }}>
          {SECTIONS.find((s) => s.key === active)!.label}
        </h1>
        <Sec />
      </div>
    </div>
  );
}
