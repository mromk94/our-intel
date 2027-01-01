'use client';

import { useState } from 'react';
import {
  Avatar,
  BottomNav,
  BottomSheet,
  Button,
  CategorySelector,
  CommentItem,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FilterChip,
  Flag,
  IconButton,
  ImageGallery,
  Input,
  IntelCard,
  LocationHeader,
  LocationPill,
  LocationSelector,
  MapMarker,
  Modal,
  ProfileCard,
  SearchField,
  Select,
  Skeleton,
  SkeletonCard,
  StatCard,
  StatusIndicator,
  TopNav,
  VerificationBadge,
  VideoPreview,
  useTheme,
  useToast,
} from '@our-intel/ui';
import { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';

const ph = (hex: string, label = '') =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${hex}"/><text x="320" y="185" text-anchor="middle" fill="#98A6B8" font-family="sans-serif" font-size="20">${label}</text></svg>`,
  )}`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="oi-section">
      <h2 className="oi-section__title">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignSystemPage() {
  const { setTheme, resolvedTheme } = useTheme();
  const { toast } = useToast();
  const [themeChoice, setThemeChoice] = useState('system');
  const [nav, setNav] = useState('feed');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [chipOn, setChipOn] = useState(true);
  const [location, setLocation] = useState<{ country?: string; adminArea?: string; locality?: string }>({});
  const [category, setCategory] = useState<{ category?: string; subcategory?: string }>({});

  return (
    <main
      style={{
        maxWidth: 'var(--oi-container-lg)',
        margin: '0 auto',
        padding: 'calc(64px + var(--oi-space-10)) var(--oi-page-gutter) 120px',
      }}
    >
      <TopNav
        title="Design system"
        leading={
          <span style={{ color: 'var(--oi-accent-primary)', fontWeight: 800, fontSize: 16, letterSpacing: '0.02em' }}>
            OUR INTEL
          </span>
        }
        actions={
          <div className="oi-row" style={{ marginBottom: 0 }}>
            <Select
              aria-label="Theme"
              value={themeChoice}
              onChange={(e) => {
                const v = e.target.value as 'system' | 'light' | 'dark';
                setThemeChoice(v);
                setTheme(v);
              }}
              options={[
                { value: 'system', label: `System (${resolvedTheme})` },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
            <Avatar name="Obozunya Larry" />
          </div>
        }
      />

      <Section title="Glass surfaces — Atmospheric Intelligence">
        <div className="oi-grid oi-grid--2">
          {(
            [
              ['primary', 'Primary glass — navigation, sticky headers, major overlays'],
              ['secondary', 'Secondary glass — cards, contextual controls'],
              ['floating', 'Floating glass — popovers, sheets, quick actions'],
              ['ambient', 'Ambient glass — large atmospheric background surfaces'],
            ] as const
          ).map(([variant, label]) => (
            <div
              key={variant}
              className={`oi-glass oi-glass--${variant}`}
              style={{ padding: 'var(--oi-space-5)' }}
            >
              <p className="oi-card-title">{variant}</p>
              <p className="oi-caption" style={{ marginTop: 4 }}>{label}</p>
            </div>
          ))}
        </div>
        <p className="oi-caption" style={{ marginTop: 8 }}>
          Translucent + backdrop-blur when supported; high-contrast solid fallback
          otherwise and under prefers-reduced-transparency. Ambient orbs respect
          prefers-reduced-motion.
        </p>
      </Section>

      <Section title="Typography">
        <h1 className="oi-display">Display — The world, reported by the people living in it.</h1>
        <h2 className="oi-title">Screen title — Lagos election watch</h2>
        <h3 className="oi-section-title" style={{ textTransform: 'none' }}>
          Section title — Trending reports
        </h3>
        <h4 className="oi-card-title">Card title — INEC suspends collation</h4>
        <p className="oi-body">Body — Residents of Ikeja report delays at polling units…</p>
        <p className="oi-body-sm oi-text-secondary">Body small · secondary — Supporting detail.</p>
        <p className="oi-meta">Metadata — 12 min ago · 1.2k views · 3 sources</p>
        <p className="oi-caption">Caption — Screenshot submitted by field correspondent</p>
        <p className="oi-overline">Overline — Breaking</p>
        <p className="oi-stat-value">48,291</p>
      </Section>

      <Section title="Buttons">
        <div className="oi-row">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
        </div>
        <div className="oi-row">
          <Button size="sm">Small</Button>
          <Button>Medium</Button>
          <Button size="lg">Large</Button>
          <Button iconLeft="↗">With icon</Button>
          <Button loading>Loading</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="oi-row">
          <IconButton label="Confirm report">✓</IconButton>
          <IconButton label="Comments" bordered>💬</IconButton>
          <IconButton label="Active state" active>★</IconButton>
          <IconButton label="Small" size="sm">✕</IconButton>
          <IconButton label="Disabled" disabled>⚑</IconButton>
        </div>
      </Section>

      <Section title="Inputs">
        <Input label="Display name" placeholder="Your name" hint="Shown on your public reports." />
        <Input label="Email" error="Enter a valid email address." placeholder="you@example.com" />
        <Input label="Field notes" value="Confirmed by two sources" readOnly />
        <SearchField
          placeholder="Search reports, places, people…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch('')}
        />
        <Select
          label="Dropdown selector"
          placeholder="Choose one"
          options={[
            { value: 'a', label: 'Option A' },
            { value: 'b', label: 'Option B' },
          ]}
        />
      </Section>

      <Section title="Selectors">
        <LocationSelector
          countries={[
            { value: 'ng', label: '🇳🇬 Nigeria' },
            { value: 'br', label: '🇧🇷 Brazil' },
            { value: 'in', label: '🇮🇳 India' },
          ]}
          adminAreas={[
            { value: 'lagos', label: 'Lagos' },
            { value: 'abuja', label: 'FCT Abuja' },
          ]}
          localities={[
            { value: 'ikeja', label: 'Ikeja' },
            { value: 'lekki', label: 'Lekki' },
          ]}
          value={location}
          onChange={setLocation}
        />
        <CategorySelector
          categories={[
            {
              key: 'elections',
              label: 'Elections & Politics',
              subcategories: [
                { value: 'voting', label: 'Voting & Turnout' },
                { value: 'results', label: 'Results & Counting' },
              ],
            },
            { key: 'security', label: 'Crime & Safety' },
          ]}
          value={category}
          onChange={setCategory}
        />
      </Section>

      <Section title="Flags, pills, badges, status, chips">
        <div className="oi-row">
          <Flag countryCode="NG" label="Nigeria" /> <Flag countryCode="BR" /> <Flag countryCode="IN" />{' '}
          <Flag countryCode="JP" size="lg" />
        </div>
        <div className="oi-row">
          <LocationPill countryCode="NG" label="Nigeria · Lagos" />
          <LocationPill countryCode="BR" label="Brazil · São Paulo" accent />
          <LocationPill countryCode="IN" label="India · Mumbai" />
        </div>
        <div className="oi-row">
          <VerificationBadge status={VerificationStatus.Verified} />
          <VerificationBadge status={VerificationStatus.Corroborated} />
          <VerificationBadge status={VerificationStatus.Unverified} />
          <VerificationBadge status={VerificationStatus.Disputed} />
          <VerificationBadge status={VerificationStatus.FalseOrRetracted} />
          <VerificationBadge status={VerificationStatus.Verified} compact />
        </div>
        <div className="oi-row">
          <StatusIndicator status={IncidentStatus.Active} />
          <StatusIndicator status={IncidentStatus.Developing} />
          <StatusIndicator status={IncidentStatus.Resolved} />
          <StatusIndicator status={IncidentStatus.Closed} showLabel={false} />
        </div>
        <div className="oi-row">
          <FilterChip active={chipOn} onClick={() => setChipOn(!chipOn)} count={24}>
            Elections
          </FilterChip>
          <FilterChip>Lagos</FilterChip>
          <FilterChip count={7}>This week</FilterChip>
        </div>
      </Section>

      <Section title="Location header (signature)">
        <div className="oi-surface" style={{ borderRadius: 'var(--oi-radius-md)', padding: 'var(--oi-space-5)' }}>
          <div className="oi-stack" style={{ gap: 'var(--oi-space-5)' }}>
            <LocationHeader
              countryCode="NG"
              country="Nigeria"
              region="Lagos"
              category={{ key: 'elections', label: 'Election' }}
            />
            <LocationHeader
              countryCode="BR"
              country="Brazil"
              region="São Paulo"
              locality="Pinheiros"
              category={{ key: 'traffic', label: 'Traffic' }}
            />
            <LocationHeader countryCode="IS" country="Iceland" landmark="Near Keflavík Airport" />
          </div>
        </div>
      </Section>

      <Section title="Cards">
        <div className="oi-grid oi-grid--2">
          <IntelCard
            intel={{
              id: 'r1',
              countryCode: 'NG',
              country: 'Nigeria',
              region: 'Lagos',
              category: { key: 'elections', label: 'Election' },
              author: { username: 'adaeze_field', displayName: 'Adaeze O.' },
              relativeTime: '12m ago',
              title: 'INEC suspends collation in Lagos after ballot-snatching report',
              description:
                'Multiple eyewitness reports describe armed men seizing ballot boxes in Alimosho. Officials paused counting pending review.',
              verificationStatus: VerificationStatus.Verified,
              incidentStatus: IncidentStatus.Developing,
              stats: { confirmations: 48, updates: 3, comments: 214, reactions: 902 },
            }}
            onPress={(id) => toast(`Open report ${id}`)}
          />
          <IntelCard
            intel={{
              id: 'r2',
              countryCode: 'IN',
              country: 'India',
              region: 'Mumbai',
              category: { key: 'infrastructure', label: 'Infrastructure' },
              author: null,
              relativeTime: '1h ago',
              description: 'Mumbai local trains halted on the Western line between Churchgate and Bandra.',
              verificationStatus: VerificationStatus.Corroborated,
              stats: { confirmations: 6, updates: 0, comments: 12, reactions: 30 },
            }}
            onPress={(id) => toast(`Open report ${id}`)}
          />
          <ProfileCard
            name="Adaeze Okonkwo"
            handle="adaeze_field"
            verified
            meta="Lagos, Nigeria · 342 reports"
            action={<Button size="sm">Follow</Button>}
          />
          <div className="oi-stack" style={{ gap: 'var(--oi-space-5)' }}>
            <CommentItem
              comment={{
                id: 'c1',
                author: { name: 'Chidi N.', handle: 'chidi' },
                relativeTime: '8m ago',
                text: 'Confirmed — was at PU 12-04. Materials arrived 90 minutes late.',
                replies: [
                  {
                    id: 'c2',
                    author: { name: 'Anonymous', handle: 'anon' },
                    relativeTime: '5m ago',
                    text: 'Any photos of the unit list?',
                  },
                ],
              }}
              onPostReply={async (id, body) => { toast(`Reply to ${id}: ${body}`); return true; }}
              onReact={(id, kind) => toast(`Reacted ${kind} on ${id}`)}
            />
          </div>
        </div>
      </Section>

      <Section title="Media">
        <div className="oi-grid oi-grid--2">
          <VideoPreview item={{ url: ph('#182333', 'VIDEO'), kind: 'video', durationSec: 83 }} />
          <ImageGallery
            items={[
              { url: ph('#12263C', '1'), kind: 'image' },
              { url: ph('#0F2B21', '2'), kind: 'image' },
              { url: ph('#2E2410', '3'), kind: 'image' },
              { url: ph('#182333', '4'), kind: 'image' },
              { url: ph('#111824', '5'), kind: 'image' },
            ]}
          />
        </div>
      </Section>

      <Section title="Statistics & map markers">
        <div className="oi-grid oi-grid--4">
          <StatCard label="Reports today" value="1,284" delta={{ value: '12%', direction: 'up', label: 'vs yesterday' }} />
          <StatCard label="Active incidents" value="64" delta={{ value: '3', direction: 'down' }} />
          <StatCard label="Verified" value="82%" delta={{ value: 'stable', direction: 'flat' }} />
          <StatCard label="Correspondents" value="9,412" icon="🌐" />
        </div>
        <div className="oi-row">
          <MapMarker category="elections" incidentStatus="developing" />
          <MapMarker category="security" />
          <MapMarker category="infrastructure" count={24} />
          <MapMarker category="weather" />
          <MapMarker category="community" count={102} />
        </div>
      </Section>

      <Section title="Overlays & feedback">
        <div className="oi-row">
          <Button variant="secondary" onClick={() => setSheetOpen(true)}>
            Open bottom sheet
          </Button>
          <Button variant="secondary" onClick={() => setModalOpen(true)}>
            Open modal
          </Button>
          <Button variant="danger" onClick={() => setConfirmOpen(true)}>
            Open confirm dialog
          </Button>
          <Button variant="secondary" onClick={() => toast('Saved to your watchlist', 'success')}>
            Success toast
          </Button>
          <Button variant="secondary" onClick={() => toast('Report removed', 'error')}>
            Error toast
          </Button>
        </div>
        <div className="oi-grid oi-grid--2">
          <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
            <Skeleton width="70%" height={16} />
            <Skeleton width="40%" height={12} />
            <Skeleton height={120} />
            <SkeletonCard />
          </div>
          <div className="oi-stack">
            <EmptyState
              icon="🗺"
              title="No reports here yet"
              body="Be the first to report what&rsquo;s happening in this location."
              action={{ label: 'Create report', onPress: () => toast('Navigate to composer') }}
            />
            <ErrorState
              title="Couldn&rsquo;t load the feed"
              body="The server is unreachable. Check your connection."
              action={{ label: 'Retry', onPress: () => toast('Retrying…') }}
            />
          </div>
        </div>
      </Section>

      <BottomNav
        items={[
          { key: 'feed', label: 'Feed', icon: '📰' },
          { key: 'map', label: 'Map', icon: '🗺' },
          { key: 'alerts', label: 'Alerts', icon: '🔔' },
          { key: 'profile', label: 'You', icon: '👤' },
        ]}
        activeKey={nav}
        onSelect={setNav}
        report={{ label: 'Report', icon: '＋', onPress: () => toast('Open report composer') }}
      />

      <BottomSheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Sheet title">
        <p className="oi-body">
          Filter, sort, or preview content without leaving context. Escape or tap outside to dismiss.
        </p>
      </BottomSheet>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Report a correction"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => setModalOpen(false)}>Submit</Button>
          </>
        }
      >
        Describe what&rsquo;s inaccurate about this report. A moderator will review it.
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        title="Retract report?"
        body="This removes the report from public feeds. Verification history is preserved for moderators."
        confirmLabel="Retract"
        destructive
        onConfirm={() => setConfirmOpen(false)}
        onCancel={() => setConfirmOpen(false)}
      />
    </main>
  );
}
