'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api, getToken } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import { usePrefs, updatePrefs, type Prefs, type Shortcut } from '../../../lib/prefs';
import { IPin, IProfile, IX, inlineIcon } from '../../../components/icons';

interface GeoFollowRow {
  id: string;
  targetType: string;
  target?: { id: string; name: string; iso2?: string } | null;
  categoryKeys: string[];
  frequency: string;
}
interface TopicFollowRow { id: string; category: { id: string; key: string; label: string }; subcategory?: { id: string; label: string } | null }
interface CategoryRow { id: string; key: string; label: string }
interface GeoHit { type: string; id: string; name: string; path?: string[] }

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="oi-row" style={{ justifyContent: 'space-between', padding: 'var(--oi-space-3) 0', borderBottom: '1px solid var(--oi-border-subtle)', alignItems: 'center' }}>
      <div className="oi-stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <span className="oi-card-title" style={{ fontSize: 14 }}>{title}</span>
        {hint && <span className="oi-caption">{hint}</span>}
      </div>
      <div style={{ flex: 'none', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>{children}</div>
    </div>
  );
}

function Opt<T extends string>({ value, current, onPick, label }: { value: T; current: T; onPick: (v: T) => void; label: string }) {
  return (
    <button
      className={`oi-perfmode${current === value ? ' oi-perfmode--on' : ''}`}
      role="radio" aria-checked={current === value} onClick={() => onPick(value)}
    >{label}</button>
  );
}

const PRESET_SHORTCUTS: Shortcut[] = [
  { label: 'Saved Intel', href: '/collections' },
  { label: 'Flooding', href: '/trends' },
  { label: 'Election Watch', href: '/trends' },
  { label: 'Missions', href: '/missions' },
  { label: 'Digest', href: '/digest' },
];

/** Personalization — what you follow, how the feed leans, how the app looks. */
export default function PreferencesPage() {
  const prefs = usePrefs();
  // Post-mount gate — reading getToken() during render diverges SSR/client.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getToken()), []);
  const [notice, setNotice] = useState<string | null>(null);
  const [geoFollows, setGeoFollows] = useState<GeoFollowRow[]>([]);
  const [topicFollows, setTopicFollows] = useState<TopicFollowRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const [newLabel, setNewLabel] = useState('');
  const [newHref, setNewHref] = useState('');
  const geoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = (m: string) => { setNotice(m); setTimeout(() => setNotice(null), 3000); };

  const load = useCallback(async () => {
    if (!signedIn) return;
    const [g, t, c] = await Promise.all([
      api.get<GeoFollowRow[]>('/v1/social/geo/following'),
      api.get<TopicFollowRow[]>('/v1/social/topics/following'),
      api.get<{ items?: CategoryRow[] } | CategoryRow[]>('/v1/categories'),
    ]);
    if (g.ok && g.data) setGeoFollows(g.data);
    if (t.ok && t.data) setTopicFollows(t.data);
    if (c.ok && c.data) setCategories(Array.isArray(c.data) ? c.data : (c.data.items ?? []));
  }, [signedIn]);

  useEffect(() => { void load(); }, [load]);

  const searchGeo = (q: string) => {
    setGeoQuery(q);
    if (geoTimer.current) clearTimeout(geoTimer.current);
    if (q.trim().length < 2) { setGeoHits([]); return; }
    geoTimer.current = setTimeout(async () => {
      const r = await api.get<{ items?: GeoHit[] } | GeoHit[]>(`/v1/geography/search?q=${encodeURIComponent(q.trim())}&limit=6`);
      if (r.ok && r.data) setGeoHits(Array.isArray(r.data) ? r.data : (r.data.items ?? []));
    }, 250);
  };

  const followGeo = async (h: GeoHit) => {
    const r = await api.post(`/v1/social/geo/${h.type}/${h.id}/follow`);
    flash(r.ok ? `Following ${h.name}` : friendlyError(r.error, 'Could not follow that place'));
    setGeoQuery(''); setGeoHits([]);
    void load();
  };
  const unfollowGeo = async (f: GeoFollowRow) => {
    if (!f.target) return;
    await api.del(`/v1/social/geo/${f.targetType}/${f.target.id}/follow`);
    void load();
  };
  const toggleTopic = async (c: CategoryRow) => {
    const followed = topicFollows.some((t) => t.category.id === c.id && !t.subcategory);
    const r = followed
      ? await api.del(`/v1/social/topics/${c.id}/follow`)
      : await api.post(`/v1/social/topics/${c.id}/follow`, {});
    if (!r.ok) flash(friendlyError(r.error, 'Topic change failed'));
    void load();
  };

  const addShortcut = async (s: Shortcut) => {
    if (prefs.shortcuts.some((x) => x.label === s.label)) return;
    await updatePrefs({ shortcuts: [...prefs.shortcuts, s].slice(0, 8) });
  };
  const removeShortcut = async (label: string) =>
    updatePrefs({ shortcuts: prefs.shortcuts.filter((s) => s.label !== label) });

  return (
    <ScreenStub title="Preferences" purpose="What you follow and how Our Intel looks and leans for you.">
      {notice && <p className="oi-caption" style={{ color: 'var(--oi-accent-primary)' }}>{notice}</p>}
      {!signedIn && (
        <EmptyState icon={<IProfile size={30} />} title="Sign in to personalize"
          body="Followed places, topics and feed defaults are saved to your account. You can still set display options on this device."
          action={{ label: 'Sign in', onPress: () => (location.href = '/auth/login') }} />
      )}

      {/* ---- places ---- */}
      <h3 className="oi-card-title" style={{ margin: 'var(--oi-space-5) 0 var(--oi-space-2)' }}>Places you follow</h3>
      <p className="oi-caption">Reports from these places rank higher in For You and can alert you.</p>
      {signedIn && (
        <>
          <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)', margin: 'var(--oi-space-2) 0' }}>
            <input className="oi-input" style={{ flex: '1 1 220px' }} placeholder="Add a place — city, state, venue…"
              value={geoQuery} onChange={(e) => searchGeo(e.target.value)} />
          </div>
          {geoHits.length > 0 && (
            <div className="oi-stack" style={{ gap: 4, marginBottom: 'var(--oi-space-3)' }}>
              {geoHits.map((h) => (
                <button key={`${h.type}-${h.id}`} className="oi-row" style={{ justifyContent: 'space-between', border: '1px solid var(--oi-border-subtle)', borderRadius: 'var(--oi-radius-md)', padding: '8px 10px', background: 'none', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                  onClick={() => void followGeo(h)}>
                  <span>{h.name} <span className="oi-caption">{h.type.toLowerCase().replace('_', ' ')}{h.path?.length ? ` · ${h.path.join(' › ')}` : ''}</span></span>
                  <span aria-hidden style={{ color: 'var(--oi-accent-primary)' }}>+ follow</span>
                </button>
              ))}
            </div>
          )}
          <div className="oi-stack" style={{ gap: 4 }}>
            {geoFollows.map((f) => (
              <div key={f.id} className="oi-row" style={{ justifyContent: 'space-between' }}>
                <span>{f.target?.name ?? f.targetType} <span className="oi-caption">{f.targetType.toLowerCase().replace('_', ' ')} · alerts {f.frequency.toLowerCase()}</span></span>
                <button className="oi-comment__action" onClick={() => void unfollowGeo(f)}><IX size={12} /></button>
              </div>
            ))}
            {geoFollows.length === 0 && <p className="oi-caption">Nothing yet — search above to follow your area.</p>}
          </div>
        </>
      )}

      {/* ---- topics ---- */}
      <h3 className="oi-card-title" style={{ margin: 'var(--oi-space-5) 0 var(--oi-space-2)' }}>Topics you follow</h3>
      <p className="oi-caption">These rank higher in For You. Nothing here guesses at sensitive traits — only what you pick.</p>
      {signedIn && (
        <div className="oi-perfmodes" role="group" aria-label="Topics" style={{ flexWrap: 'wrap' }}>
          {categories.map((c) => {
            const on = topicFollows.some((t) => t.category.id === c.id && !t.subcategory);
            return (
              <button key={c.id} className={`oi-perfmode${on ? ' oi-perfmode--on' : ''}`} aria-pressed={on}
                onClick={() => void toggleTopic(c)}>{c.label}</button>
            );
          })}
        </div>
      )}
      {signedIn && topicFollows.filter((t) => t.subcategory).length > 0 && (
        <p className="oi-caption" style={{ marginTop: 6 }}>
          Subtopics: {topicFollows.filter((t) => t.subcategory).map((t) => `${t.category.label} › ${t.subcategory!.label}`).join(' · ')}
        </p>
      )}

      {/* ---- feed ---- */}
      <h3 className="oi-card-title" style={{ margin: 'var(--oi-space-5) 0 var(--oi-space-2)' }}>Your feed</h3>
      <Row title="Default feed" hint="Which tab the home page opens on">
        {(['for-you', 'following', 'global'] as const).map((s) => (
          <Opt key={s} value={s} current={prefs.feed.defaultSegment}
            label={s === 'for-you' ? 'For You' : s === 'following' ? 'Following' : 'Global'}
            onPick={(v) => void updatePrefs({ feed: { defaultSegment: v } })} />
        ))}
      </Row>
      <Row title="Default order" hint="Ranked weighs relevance; latest is newest first">
        <Opt value="ranked" current={prefs.feed.defaultSort} label="Ranked" onPick={(v) => void updatePrefs({ feed: { defaultSort: v } })} />
        <Opt value="new" current={prefs.feed.defaultSort} label="Latest" onPick={(v) => void updatePrefs({ feed: { defaultSort: v } })} />
      </Row>
      <Row title="Card density" hint="Compact shows more reports per screen">
        <Opt value="comfortable" current={prefs.feed.density} label="Comfortable" onPick={(v) => void updatePrefs({ feed: { density: v } })} />
        <Opt value="compact" current={prefs.feed.density} label="Compact" onPick={(v) => void updatePrefs({ feed: { density: v } })} />
      </Row>
      <Row title="Video autoplay" hint="Clip videos in feeds and detail pages">
        {(['wifi', 'always', 'never'] as const).map((v) => (
          <Opt key={v} value={v} current={prefs.feed.autoplay}
            label={v === 'wifi' ? 'On Wi-Fi' : v === 'always' ? 'Always' : 'Never'}
            onPick={(x) => void updatePrefs({ feed: { autoplay: x } })} />
        ))}
      </Row>

      {/* ---- interface ---- */}
      <h3 className="oi-card-title" style={{ margin: 'var(--oi-space-5) 0 var(--oi-space-2)' }}>Interface</h3>
      <Row title="Motion" hint="How much the interface animates">
        {(['full', 'reduced', 'minimal'] as const).map((v) => (
          <Opt key={v} value={v} current={prefs.interface.motion} label={v.charAt(0).toUpperCase() + v.slice(1)}
            onPick={(x) => void updatePrefs({ interface: { motion: x } })} />
        ))}
      </Row>
      <Row title="Guidance" hint="First-run tips and explanations. Turn off once you know your way around">
        <button className="oi-saver__switch" role="switch" aria-checked={prefs.interface.guidance} aria-label="Guidance"
          onClick={() => void updatePrefs({ interface: { guidance: !prefs.interface.guidance } })} />
      </Row>

      {/* ---- shortcuts ---- */}
      <h3 className="oi-card-title" style={{ margin: 'var(--oi-space-5) 0 var(--oi-space-2)' }}>Pinned shortcuts</h3>
      <p className="oi-caption">Quick links shown at the top of your feed — up to 8.</p>
      <div className="oi-stack" style={{ gap: 4 }}>
        {prefs.shortcuts.map((s) => (
          <div key={s.label} className="oi-row" style={{ justifyContent: 'space-between' }}>
            <span><IPin size={12} style={inlineIcon} /> {s.label} <span className="oi-caption">{s.href}</span></span>
            <button className="oi-comment__action" onClick={() => void removeShortcut(s.label)}><IX size={12} /></button>
          </div>
        ))}
      </div>
      <div className="oi-perfmodes" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        {PRESET_SHORTCUTS.filter((p) => !prefs.shortcuts.some((s) => s.label === p.label)).map((p) => (
          <button key={p.label} className="oi-perfmode" onClick={() => void addShortcut(p)}>+ {p.label}</button>
        ))}
      </div>
      <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)', marginTop: 'var(--oi-space-3)' }}>
        <input className="oi-input" style={{ flex: '1 1 140px' }} placeholder="Name" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
        <input className="oi-input" style={{ flex: '2 1 200px' }} placeholder="/page (e.g. /trends)" value={newHref} onChange={(e) => setNewHref(e.target.value)} />
        <Button variant="secondary" disabled={!newLabel.trim() || !newHref.trim().startsWith('/')}
          onClick={() => { void addShortcut({ label: newLabel.trim(), href: newHref.trim() }); setNewLabel(''); setNewHref(''); }}>
          Pin
        </Button>
      </div>
    </ScreenStub>
  );
}
