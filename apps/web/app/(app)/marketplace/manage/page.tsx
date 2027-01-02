'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, Input, Modal, Select, SkeletonCard, useToast } from '@our-intel/ui';
import { api } from '../../../../lib/api';
import { ScreenStub } from '../../../../components/screen-stub';
import { Stars, type Category, type ListingCard } from '../shared';

interface MyProfile {
  id: string; displayName: string; bio?: string | null; website?: string | null; verified: boolean;
  listings: (ListingCard & { status: string })[];
}
interface MyAgent { id: string; name: string; status: string }
interface Analytics {
  installCount: number; activeInstalls: number; ratingAvg: number; ratingCount: number;
  reviews: number; executions30d: number; failureRate30d: number;
}

const STATUS_TONE: Record<string, string> = {
  DRAFT: 'var(--oi-text-tertiary)', IN_REVIEW: 'var(--oi-warn, #d9a441)',
  PUBLISHED: 'var(--oi-ok, #3fb27f)', REJECTED: 'var(--oi-danger, #e06666)',
  SUSPENDED: 'var(--oi-danger, #e06666)',
};
const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft', IN_REVIEW: 'In review', PUBLISHED: 'Published',
  REJECTED: 'Rejected', SUSPENDED: 'Suspended',
};

const emptyForm = {
  agentId: '', category: 'ROUTE_SCOUT', tagline: '', description: '', icon: '',
  capabilities: '', dataAccess: '', requestedScopes: '', preset: '',
  backgroundActivity: '', externalDeps: '', version: '1.0.0', changelog: '',
};

/** Developer console — publish agents to the marketplace. */
export default function ManagePage() {
  const { toast } = useToast();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [agents, setAgents] = useState<MyAgent[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [profileForm, setProfileForm] = useState({ displayName: '', bio: '', website: '' });
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [versionFor, setVersionFor] = useState<string | null>(null);
  const [versionForm, setVersionForm] = useState({ version: '', changelog: '' });
  const [stats, setStats] = useState<Record<string, Analytics>>({});

  const load = useCallback(async () => {
    const [p, a, c] = await Promise.all([
      api.get<MyProfile>('/v1/marketplace/developer/profile'),
      api.get<MyAgent[]>('/v1/connect/agents/mine'),
      api.get<Category[]>('/v1/marketplace/categories'),
    ]);
    if (p.ok && p.data) {
      setProfile(p.data);
      setProfileForm({ displayName: p.data.displayName, bio: p.data.bio ?? '', website: p.data.website ?? '' });
    }
    if (a.ok && a.data) setAgents(a.data);
    if (c.ok && c.data) setCategories(c.data);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const saveProfile = async () => {
    const r = await api.put('/v1/marketplace/developer/profile', profileForm);
    if (r.ok) { toast('Developer profile saved'); void load(); }
    else toast(r.error ?? 'Save failed', 'error');
  };

  const createListing = async () => {
    const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
    const scopes = form.requestedScopes.split(',').map((x) => x.trim()).filter(Boolean);
    const r = await api.post('/v1/marketplace/developer/listings', {
      agentId: form.agentId, category: form.category,
      tagline: form.tagline, description: form.description,
      icon: form.icon || undefined,
      capabilities: lines(form.capabilities),
      dataAccess: lines(form.dataAccess),
      requestedScopes: scopes,
      preset: form.preset || undefined,
      backgroundActivity: form.backgroundActivity || undefined,
      externalDeps: lines(form.externalDeps),
      version: form.version, changelog: form.changelog || undefined,
    });
    if (r.ok) { toast('Listing created — submit it for review when ready.'); setCreateOpen(false); setForm(emptyForm); void load(); }
    else toast(r.error ?? 'Create failed', 'error');
  };

  const act = async (listingId: string, path: string, body?: object) => {
    const r = await api.post(`/v1/marketplace/developer/listings/${listingId}/${path}`, body ?? {});
    if (r.ok) { toast('Done'); void load(); }
    else toast(r.error ?? 'Action failed', 'error');
  };

  const loadStats = async (listingId: string) => {
    const r = await api.get<Analytics>(`/v1/marketplace/developer/listings/${listingId}/analytics`);
    if (r.ok && r.data) setStats((s) => ({ ...s, [listingId]: r.data! }));
  };

  const unlistedAgents = agents.filter((a) => !(profile?.listings ?? []).some((l) => l.agentId === a.id));

  return (
    <ScreenStub title="Marketplace — publish" purpose="List your agents, track installs and respond to reviews.">
      {loading && <SkeletonCard />}

      {!loading && (
        <div style={{ display: 'grid', gap: 'var(--oi-space-4)' }}>
          {/* ---- developer identity ---- */}
          <section className="oi-card">
            <p className="oi-card-title" style={{ margin: '0 0 10px' }}>Developer profile</p>
            <div style={{ display: 'grid', gap: 10, maxWidth: 520 }}>
              <Input placeholder="Public developer name" value={profileForm.displayName}
                onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })} />
              <Input placeholder="Bio (optional)" value={profileForm.bio}
                onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })} />
              <Input placeholder="Website (optional)" value={profileForm.website}
                onChange={(e) => setProfileForm({ ...profileForm, website: e.target.value })} />
              <div>
                <Button size="sm" disabled={profileForm.displayName.trim().length < 2} onClick={() => void saveProfile()}>
                  {profile ? 'Save profile' : 'Create profile'}
                </Button>
                {profile?.verified && <span className="oi-badge" style={{ marginLeft: 10, color: 'var(--oi-ok, #3fb27f)', borderColor: 'currentColor' }}>✓ Verified</span>}
              </div>
            </div>
          </section>

          {/* ---- listings ---- */}
          <div className="oi-row" style={{ justifyContent: 'space-between' }}>
            <p className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', margin: 0 }}>
              MY LISTINGS ({profile?.listings.length ?? 0})
            </p>
            <Button size="sm" variant="secondary" disabled={!profile || !unlistedAgents.length}
              onClick={() => setCreateOpen(true)}>
              New listing
            </Button>
          </div>
          {profile && !unlistedAgents.length && !profile.listings.length && (
            <p className="oi-caption">Register an agent under <Link href="/developers">Build</Link> first, then list it here.</p>
          )}

          {profile?.listings.map((l) => (
            <section key={l.id} className="oi-card" style={{ display: 'grid', gap: 8 }}>
              <div className="oi-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <span>
                  <Link href={`/marketplace/${l.id}`} style={{ fontWeight: 600 }}>{l.agent.name}</Link>
                  <span className="oi-caption"> v{l.version} · {l.installCount} installs</span>
                </span>
                <span className="oi-badge" style={{ color: STATUS_TONE[l.status], borderColor: 'currentColor' }}>
                  {STATUS_LABEL[l.status] ?? l.status}
                </span>
              </div>
              <Stars avg={l.ratingAvg} count={l.ratingCount} />
              {stats[l.id] && (
                <p className="oi-caption" style={{ margin: 0 }}>
                  {stats[l.id].activeInstalls} active · {stats[l.id].executions30d} executions / 30d
                  · {(stats[l.id].failureRate30d * 100).toFixed(0)}% failure · {stats[l.id].reviews} reviews
                </p>
              )}
              <div className="oi-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {(l.status === 'DRAFT' || l.status === 'REJECTED') && (
                  <Button size="sm" onClick={() => void act(l.id, 'submit')}>Submit for review</Button>
                )}
                {l.status === 'PUBLISHED' && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => { setVersionFor(l.id); setVersionForm({ version: '', changelog: '' }); }}>
                      New version
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void act(l.id, 'unpublish')}>Unpublish</Button>
                  </>
                )}
                {!stats[l.id] && (
                  <Button size="sm" variant="ghost" onClick={() => void loadStats(l.id)}>Analytics</Button>
                )}
              </div>
            </section>
          ))}

          {!loading && profile && profile.listings.length === 0 && (
            <EmptyState title="No listings yet" body="Create a developer profile, register an agent, then publish it here." />
          )}
        </div>
      )}

      {/* ---- create listing ---- */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Publish an agent"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              disabled={!form.agentId || form.tagline.trim().length < 10 || form.description.trim().length < 40 || !form.requestedScopes.trim()}
              onClick={() => void createListing()}
            >Create listing</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 10 }}>
          <Select aria-label="Agent" value={form.agentId}
            onChange={(e) => setForm({ ...form, agentId: e.target.value })}
            options={[{ value: '', label: 'Choose an agent you registered…' },
              ...unlistedAgents.map((a) => ({ value: a.id, label: a.name }))]} />
          <Select aria-label="Category" value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            options={categories.map((c) => ({ value: c.key, label: c.label }))} />
          <Input placeholder="Tagline (what it does, one line)" value={form.tagline}
            onChange={(e) => setForm({ ...form, tagline: e.target.value })} />
          <textarea className="oi-input" placeholder="Full description (min 40 chars)"
            style={{ minHeight: 80, resize: 'vertical' }} value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <Input placeholder="Icon glyph (optional — 'NW', '🧭')" value={form.icon}
            onChange={(e) => setForm({ ...form, icon: e.target.value })} />
          <textarea className="oi-input" placeholder="Capabilities — one per line"
            style={{ minHeight: 60, resize: 'vertical' }} value={form.capabilities}
            onChange={(e) => setForm({ ...form, capabilities: e.target.value })} />
          <textarea className="oi-input" placeholder="Data access disclosures — one per line"
            style={{ minHeight: 60, resize: 'vertical' }} value={form.dataAccess}
            onChange={(e) => setForm({ ...form, dataAccess: e.target.value })} />
          <Input placeholder="Requested permissions — comma-separated scope keys (e.g. routes:read, intel:search)"
            value={form.requestedScopes} onChange={(e) => setForm({ ...form, requestedScopes: e.target.value })} />
          <Input placeholder="Preset key (optional, e.g. research_assistant)" value={form.preset}
            onChange={(e) => setForm({ ...form, preset: e.target.value })} />
          <Input placeholder="Background activity (optional — 'checks your routes every 30 min')" value={form.backgroundActivity}
            onChange={(e) => setForm({ ...form, backgroundActivity: e.target.value })} />
          <textarea className="oi-input" placeholder="External services — one per line (optional)"
            style={{ minHeight: 50, resize: 'vertical' }} value={form.externalDeps}
            onChange={(e) => setForm({ ...form, externalDeps: e.target.value })} />
          <div className="oi-row" style={{ gap: 8 }}>
            <Input placeholder="Version" value={form.version} style={{ width: 110 }}
              onChange={(e) => setForm({ ...form, version: e.target.value })} />
            <Input placeholder="Changelog (optional)" value={form.changelog} style={{ flex: 1 }}
              onChange={(e) => setForm({ ...form, changelog: e.target.value })} />
          </div>
        </div>
      </Modal>

      {/* ---- new version ---- */}
      <Modal
        open={!!versionFor}
        onClose={() => setVersionFor(null)}
        title="Release a new version"
        footer={
          <>
            <Button variant="ghost" onClick={() => setVersionFor(null)}>Cancel</Button>
            <Button disabled={!versionForm.version.trim()} onClick={async () => {
              await act(versionFor!, 'versions', versionForm);
              setVersionFor(null);
              toast('Version released — the listing re-enters review.');
            }}>Release</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 10 }}>
          <Input placeholder="Version (e.g. 1.1.0)" value={versionForm.version}
            onChange={(e) => setVersionForm({ ...versionForm, version: e.target.value })} />
          <textarea className="oi-input" placeholder="What changed"
            style={{ minHeight: 70, resize: 'vertical' }} value={versionForm.changelog}
            onChange={(e) => setVersionForm({ ...versionForm, changelog: e.target.value })} />
          <p className="oi-caption" style={{ margin: 0 }}>Publishing a new version on a live listing sends it back through staff review.</p>
        </div>
      </Modal>
    </ScreenStub>
  );
}
