'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, CategorySelector, Select } from '@our-intel/ui';
import type { CategoryKey } from '@our-intel/design-tokens';
import { api } from '../../../lib/api';
import { nudge, say } from '../../../lib/delight';
import { markExplored } from '../../../lib/learn';
import { friendlyError } from '../../../lib/plain';
import { outboxEnqueue, outboxList, installOutboxFlush, type OutboxItem } from '../../../lib/offline';
import { optimizeImage, uploadMedia, type MediaKind, type UploadHandle } from '../../../lib/upload';
import { ICamera, ICheck, ICheckCircle, IClips, IInbox, IMic, IPin, IX } from '../../../components/icons';

const STEPS = ['Describe', 'Where', 'What it concerns', 'Photos & video', 'Review'] as const;

const REPORT_TYPES = [
  { value: 'OBSERVATION', label: 'Something I saw or heard' },
  { value: 'INCIDENT', label: 'An event happening now' },
  { value: 'ANNOUNCEMENT', label: 'An official or community notice' },
  { value: 'REQUEST', label: 'A question for the community' },
];

const flagEmoji = (iso2?: string | null) =>
  iso2 ? String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '';

interface GeoOption { id: string; name: string; iso2?: string; kind?: string }
interface GeoHit { type: 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK'; id: string; name: string; path: string[]; population: number | null }
interface Category { id: string; key: string; label: string; subcategories: { id: string; key: string; label: string }[] }
interface MediaItem {
  mediaId?: string; name: string; previewUrl?: string;
  status: 'optimizing' | 'signing' | 'uploading' | 'processing' | 'ready' | 'failed';
  progress: number; error?: string;
  /** Kept so an offline publish can queue the file itself. */
  file?: File;
  /** True when the payload was client-side compressed before upload. */
  optimized?: boolean;
  /** Live upload handle — present while an upload can still be cancelled. */
  handle?: UploadHandle;
}
interface Suggestions {
  classification: {
    suggestedCategoryKey: string | null; confidence: number; matchedTerms: string[];
    category: { id: string; key: string; label: string } | null;
    subcategories: { id: string; key: string; label: string }[];
  };
  titleSuggestion: string | null;
  relatedIncidents: { id: string; publicRef: string; title: string; status: string; country: { iso2: string; name: string } | null; adminArea: { name: string } | null; _count: { reports: number } }[];
}

type DraftFields = {
  description: string; title: string; anonymous: boolean; reportType: string;
  countryId: string; adminAreaId: string; localityId: string; landmarkId: string;
  addressText: string; eventAt: string; lng: string; lat: string;
  categoryId: string; subcategoryId: string;
  countryName: string; areaName: string; localityName: string; landmarkName: string;
  countryIso2: string;
};
const EMPTY: DraftFields = {
  description: '', title: '', anonymous: false, reportType: 'OBSERVATION',
  countryId: '', adminAreaId: '', localityId: '', landmarkId: '',
  addressText: '', eventAt: '', lng: '', lat: '',
  categoryId: '', subcategoryId: '',
  countryName: '', areaName: '', localityName: '', landmarkName: '', countryIso2: '',
};

const LOCAL_KEY = 'oi-composer-draft';
const RECENT_GEO_KEY = 'oi-composer-geo-recent';

/**
 * Report composer — a floating, progressive workspace.
 *  - Server drafts autosave (POST /intel/drafts → PATCH) + a localStorage
 *    mirror so an offline/crashed session restores instantly
 *  - AI compose-suggestions run on a debounce and surface as dismissible
 *    chips — category, title, related open incidents; all rejectable
 *  - Geography: unified search → recents → cascaded browse, breadcrumbs,
 *    country flags; exact GPS never required
 *  - Media: drag-drop / picker, XHR upload progress, per-item status
 *  - Publish only animates after the backend confirms; draft + local
 *    snapshot clear on success so nothing double-submits
 */
export default function ReportPage() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [published, setPublished] = useState<{ id: string; publicRef: string } | null>(null);
  const [queued, setQueued] = useState<OutboxItem | null>(null);
  const [publishFailures, setPublishFailures] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'restored'>('idle');

  const [draft, setDraft] = useState<DraftFields>(EMPTY);
  const [media, setMedia] = useState<MediaItem[]>([]);

  // --- taxonomy + geography --------------------------------------------------
  const [countries, setCountries] = useState<GeoOption[]>([]);
  const [areas, setAreas] = useState<GeoOption[]>([]);
  const [localities, setLocalities] = useState<GeoOption[]>([]);
  const [landmarks, setLandmarks] = useState<GeoOption[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  useEffect(() => {
    markExplored('report');

    api.get<GeoOption[]>('/v1/geography/countries').then((r) => {
      if (r.ok) setCountries(Array.isArray(r.data) ? r.data : []);
    });
    api.get<Category[]>('/v1/categories').then((r) => {
      if (r.ok) setCategories(Array.isArray(r.data) ? r.data : []);
    });
  }, []);

  useEffect(() => {
    if (!draft.countryId) return setAreas([]);
    api.get<{ items?: GeoOption[] }>(`/v1/geography/countries/${draft.countryId}/admin-areas`)
      .then((r) => r.ok && setAreas(r.data?.items ?? []));
  }, [draft.countryId]);

  useEffect(() => {
    if (!draft.adminAreaId) return setLocalities([]);
    api.get<{ items?: GeoOption[] }>(`/v1/geography/admin-areas/${draft.adminAreaId}/localities`)
      .then((r) => r.ok && setLocalities(r.data?.items ?? []));
  }, [draft.adminAreaId]);

  useEffect(() => {
    if (!draft.localityId) return setLandmarks([]);
    api.get<GeoOption[]>(`/v1/geography/localities/${draft.localityId}/landmarks`)
      .then((r) => r.ok && setLandmarks(Array.isArray(r.data) ? r.data : []));
  }, [draft.localityId]);

  // --- geo search + recents --------------------------------------------------
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const [geoSearching, setGeoSearching] = useState(false);
  const [recentGeo, setRecentGeo] = useState<GeoHit[]>([]);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [preciseOpen, setPreciseOpen] = useState(false);

  useEffect(() => {
    try { setRecentGeo(JSON.parse(localStorage.getItem(RECENT_GEO_KEY) ?? '[]')); } catch { /* noop */ }
  }, []);

  const geoSeq = useRef(0);
  const geoBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = geoQuery.trim();
    if (q.length < 2) { setGeoHits([]); setGeoSearching(false); return; }
    const seq = ++geoSeq.current;
    setGeoSearching(true);
    const t = setTimeout(() => {
      void api.get<GeoHit[]>(`/v1/geography/search?q=${encodeURIComponent(q)}`)
        .then((r) => {
          // Ignore out-of-order responses — a slow earlier query must not
          // overwrite hits for what the user has since typed.
          if (seq !== geoSeq.current) return;
          setGeoSearching(false);
          if (r.ok) setGeoHits(Array.isArray(r.data) ? r.data : []);
        });
    }, 250);
    return () => clearTimeout(t);
  }, [geoQuery]);

  // Close the hit list on outside tap / Escape without losing the query.
  useEffect(() => {
    if (!geoHits.length) return;
    const onDown = (e: PointerEvent) => {
      if (geoBoxRef.current && !geoBoxRef.current.contains(e.target as Node)) setGeoHits([]);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setGeoHits([]); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [geoHits.length]);

  const pushRecent = (hit: GeoHit) => {
    setRecentGeo((rs) => {
      const next = [hit, ...rs.filter((r) => !(r.id === hit.id && r.type === hit.type))].slice(0, 6);
      try { localStorage.setItem(RECENT_GEO_KEY, JSON.stringify(next)); } catch { /* noop */ }
      return next;
    });
  };

  const applyGeoHit = (hit: GeoHit) => {
    pushRecent(hit);
    setGeoQuery(''); setGeoHits([]);
    // hit.path is the top-down ancestor NAMES ([country, …areas,
    // locality?, picked]) — use them to show the full resolved chain in
    // the crumb immediately; the server backfills the ancestor ids on
    // the next draft save.
    const p = hit.path;
    const name = hit.name;
    const patch: Partial<DraftFields> =
      hit.type === 'COUNTRY' ? { countryId: hit.id, countryName: name, countryIso2: '',
        adminAreaId: '', localityId: '', landmarkId: '', areaName: '', localityName: '', landmarkName: '' }
      : hit.type === 'ADMIN_AREA' ? { countryName: p[0] ?? '', adminAreaId: hit.id, areaName: name,
        localityId: '', landmarkId: '', localityName: '', landmarkName: '' }
      : hit.type === 'LOCALITY' ? { countryName: p[0] ?? '', areaName: p.length > 2 ? p[p.length - 2] : '',
        localityId: hit.id, localityName: name, landmarkId: '', landmarkName: '' }
      // LANDMARK — only the 4-level path [country, area, locality,
      // name] is unambiguous; shorter paths mean no locality and no
      // country in the chain, so leave prior ancestor names alone.
      : { ...(p.length >= 4
        ? { countryName: p[0], areaName: p[p.length - 3], localityName: p[p.length - 2] }
        : {}),
        landmarkId: hit.id, landmarkName: name };
    setDraft((d) => {
      const next = { ...d, ...patch };
      mirrorLocal(next, step, draftId);
      return next;
    });
    scheduleSave();
  };

  // --- local draft mirror + restore ------------------------------------------
  const fieldsRef = useRef(draft);
  fieldsRef.current = draft;
  const hydrated = useRef(false);

  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return;
      const snap = JSON.parse(raw) as { draft?: DraftFields; step?: number; draftId?: string; ts?: number };
      if (!snap.draft || (!snap.draft.description?.trim() && !snap.draft.title?.trim())) return;
      setDraft({ ...EMPTY, ...snap.draft });
      if (snap.step && snap.step < STEPS.length) setStep(snap.step);
      if (snap.draftId) setDraftId(snap.draftId);
      setSaveState('restored');
    } catch { /* noop */ }
  }, []);

  const mirrorLocal = useCallback((d: DraftFields, s: number, id: string | null) => {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ draft: d, step: s, draftId: id, ts: Date.now() }));
    } catch { /* noop */ }
  }, []);

  // --- server draft autosave --------------------------------------------------
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const draftBody = useCallback(() => {
    const d = fieldsRef.current;
    return {
      reportType: d.reportType, title: d.title || undefined, description: d.description || undefined,
      countryId: d.countryId || undefined, adminAreaId: d.adminAreaId || undefined,
      localityId: d.localityId || undefined, landmarkId: d.landmarkId || undefined,
      addressText: d.addressText || undefined, eventAt: d.eventAt || undefined,
      lng: d.lng ? Number(d.lng) : undefined, lat: d.lat ? Number(d.lat) : undefined,
      categoryId: d.categoryId || undefined, subcategoryId: d.subcategoryId || undefined,
      anonymousDisplay: d.anonymous,
    };
  }, []);

  const persist = useCallback(async () => {
    const d = fieldsRef.current;
    if (!d.description.trim() && !d.title.trim()) return;
    setSaveState('saving');
    const body = draftBody();
    const res = draftId
      ? await api.patch<{ id: string }>(`/v1/intel/${draftId}`, body)
      : await api.post<{ id: string }>('/v1/intel/drafts', body);
    if (res.ok) {
      if (!draftId && res.data?.id) setDraftId(res.data.id);
      setSaveState('saved');
    } else {
      setSaveState('error');
    }
  }, [draftId, draftBody]);

  const scheduleSave = useCallback(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void persist(), 900);
  }, [persist]);

  const set = <K extends keyof DraftFields>(k: K, v: DraftFields[K]) => {
    setDraft((d) => {
      const next = { ...d, [k]: v };
      mirrorLocal(next, step, draftId);
      return next;
    });
    scheduleSave();
  };

  // --- AI compose suggestions -------------------------------------------------
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  useEffect(() => {
    const text = draft.description.trim();
    if (text.length < 24) { setSuggestions(null); return; }
    const t = setTimeout(() => {
      void api.post<Suggestions>('/v1/ai/compose-suggestions', {
        text, title: draft.title || undefined,
        countryId: draft.countryId || undefined, adminAreaId: draft.adminAreaId || undefined,
      }).then((r) => { if (r.ok && r.data) setSuggestions(r.data); });
    }, 800);
    return () => clearTimeout(t);
  }, [draft.description, draft.title, draft.countryId, draft.adminAreaId]);

  const dismiss = (key: string) => setDismissed((s) => new Set([...s, key]));

  // --- media: sign → XHR PUT with progress → complete --------------------------
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const kindFor = (type: string) =>
    type.startsWith('image/') ? 'IMAGE' : type.startsWith('video/') ? 'VIDEO' : type.startsWith('audio/') ? 'AUDIO' : null;

  const attach = async (file: File) => {
    const kind = kindFor(file.type);
    const item: MediaItem = {
      name: file.name, status: 'signing', progress: 0, file,
      previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
    };
    setMedia((m) => [...m, item]);
    const mark = (patch: Partial<MediaItem>) =>
      setMedia((m) => m.map((x) => (x === item ? { ...x, ...patch } : x)));

    if (!kind) return mark({ status: 'failed', error: 'Unsupported file type' });

    // Client-side compression first — every byte saved here saves upload
    // time and downstream storage. The re-encode also strips EXIF at source.
    mark({ status: 'optimizing' });
    let payload: Blob = file;
    let contentType = file.type;
    if (kind === 'IMAGE') {
      const opt = await optimizeImage(file);
      payload = opt.blob;
      contentType = opt.contentType;
      if (opt.optimized) mark({ optimized: true });
    }

    // Media attaches to a draft — create one synchronously if autosave
    // hasn't produced an id yet.
    let reportId = draftId;
    if (!reportId) {
      const res = await api.post<{ id: string }>('/v1/intel/drafts', {
        description: fieldsRef.current.description || '(draft)',
      });
      if (!res.ok || !res.data?.id) {
        return mark({ status: 'failed', error: res.error ?? 'Could not create draft' });
      }
      reportId = res.data.id;
      setDraftId(reportId);
    }

    mark({ status: 'uploading' });
    const handle = uploadMedia(
      reportId, kind, payload, contentType,
      (pct) => mark({ progress: pct }),
    );
    mark({ handle });
    const res = await handle.promise;
    if (res.cancelled) {
      return setMedia((m) => m.filter((x) => x !== item));
    }
    if (!res.ok) return mark({ status: 'failed', error: res.error ?? 'Upload failed', handle: undefined });
    mark({ status: 'processing', progress: 100, mediaId: res.mediaId, handle: undefined });
    mark({ status: 'ready' });
  };

  // --- publish -----------------------------------------------------------------
  const canNext =
    step === 0 ? draft.description.trim().length >= 20
    // The server backfills ancestor ids from the deepest pick — a
    // landmark or locality alone satisfies "a meaningful area"; a bare
    // country can never publish, so it must not unlock Continue.
    : step === 1 ? !!(draft.adminAreaId || draft.localityId || draft.landmarkId || (draft.lng && draft.lat))
    : step === 2 ? !!draft.categoryId
    : true;

  const next = async () => {
    if (step === STEPS.length - 1) {
      setSubmitting(true);
      setPublishFailures([]);
      await persist();
      const res = await api.post<{ id: string; publicRef: string; failures?: string[] }>(
        `/v1/intel/${draftId}/publish`,
        undefined,
        true,
        { retry: true }, // safe — same draftId dedupes server-side
      );
      setSubmitting(false);
      if (!res.ok && res.status === 0) {
        // Network failure — queue locally. Honest state: "waiting to send",
        // never "published" until the backend confirms during flush.
        const item = await outboxEnqueue(
          draftBody(),
          media.map((m) => m.file).filter((f): f is File => !!f),
        );
        try { localStorage.removeItem(LOCAL_KEY); } catch { /* noop */ }
        setQueued(item);
        setStep((s) => s + 1);
        return;
      }
      if (!res.ok) {
        setPublishFailures([friendlyError(res.error, 'Couldn\'t publish — your draft is safe. Try again.')]);
        return; // stay on review; nothing lost
      }
      // Backend confirmed — clear recovery state so nothing re-submits,
      // then reveal the confirmation.
      try { localStorage.removeItem(LOCAL_KEY); } catch { /* noop */ }
      setQueued(null);
      setPublished({ id: res.data!.id, publicRef: res.data!.publicRef });
      nudge([10, 40, 14]);
      setStep((s) => s + 1);
      return;
    }
    setStep((s) => {
      const n = s + 1;
      mirrorLocal(fieldsRef.current, n, draftId);
      return n;
    });
  };

  // Queue flush — when a queued report publishes on reconnect, promote the
  // "waiting to send" state to the real confirmation.
  useEffect(() => {
    installOutboxFlush((item) => {
      setQueued((q) => {
        if (!q || item.id !== q.id) return q;
        if (item.status === 'published' && item.publicRef) {
          setPublished({ id: '', publicRef: item.publicRef });
          setQueued(null);
        }
        return item;
      });
    });
    // A previously queued report from an earlier session may still be waiting.
    const pending = outboxList().find((i) => i.status !== 'published');
    if (pending) setQueued(pending);
  }, []);

  const back = () => setStep((s) => Math.max(0, s - 1));

  const geoSummary = useMemo(() =>
    [draft.landmarkName, draft.localityName, draft.areaName, draft.countryName].filter(Boolean).join(' · '),
  [draft.landmarkName, draft.localityName, draft.areaName, draft.countryName]);

  const categoryOptions = categories.map((c) => ({
    key: c.id as CategoryKey,
    label: c.label,
    subcategories: c.subcategories.map((s) => ({ value: s.id, label: s.label })),
  }));

  const readyMedia = media.filter((m) => m.status === 'ready');
  const sug = suggestions;

  // eventAt stores "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" — rendered as two
  // controls so the time field opens the native time wheel, not the calendar.
  const [evDate, evTime] = (draft.eventAt || '').split('T');
  const setEventDate = (v: string) =>
    set('eventAt', v ? v + (evTime ? `T${evTime}` : '') : '');
  const setEventTime = (v: string) => {
    const d = evDate || (() => {
      const n = new Date();
      return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
    })();
    set('eventAt', v ? `${d}T${v}` : d);
  };

  const stepBody = [
    // 0 — Describe ---------------------------------------------------------------
    <div key="0" className="composer-step oi-stagger">
      <h2 className="composer-hero">What&rsquo;s happening?</h2>
      <p className="oi-caption">Facts only — what you saw, heard, or can verify.</p>
      <textarea
        className="oi-input composer-textarea" rows={5} maxLength={2000} autoFocus
        placeholder="Describe what happened…"
        value={draft.description}
        onChange={(e) => set('description', e.target.value)}
      />
      {sug?.titleSuggestion && !dismissed.has('title') && (
        <button className="oi-suggest" onClick={() => { set('title', sug.titleSuggestion!); dismiss('title'); }}>
          <span className="oi-suggest__tag">Suggested headline</span>
          {sug.titleSuggestion}
          <span className="oi-suggest__dismiss" onClick={(e) => { e.stopPropagation(); dismiss('title'); }}><IX size={12} /></span>
        </button>
      )}
      <input
        className="oi-input" placeholder="Headline (optional)" maxLength={200}
        value={draft.title} onChange={(e) => set('title', e.target.value)}
      />
      <div className="oi-field">
        <span className="oi-field__label">This report is…</span>
        <div className="composer-types">
          {REPORT_TYPES.map((t) => (
            <button
              key={t.value}
              className={`oi-chip${draft.reportType === t.value ? ' oi-chip--active' : ''}`}
              onClick={() => set('reportType', t.value)}
            >{t.label}</button>
          ))}
        </div>
      </div>
      <label className="oi-body-sm composer-anon">
        <input type="checkbox" checked={draft.anonymous} onChange={(e) => set('anonymous', e.target.checked)} />
        Report anonymously — your identity stays hidden from the public
      </label>
    </div>,

    // 1 — Where ------------------------------------------------------------------
    <div key="1" className="composer-step oi-stagger">
      <h2 className="composer-hero">Where did it happen?</h2>
      {geoSummary && (
        <p className="composer-crumb">
          {flagEmoji(draft.countryIso2)} {geoSummary}
        </p>
      )}
      <div className="composer-geosearch" ref={geoBoxRef}>
        <input
          className="oi-input" placeholder="Search a place — country, state, city, landmark…"
          value={geoQuery} onChange={(e) => setGeoQuery(e.target.value)}
        />
        {geoHits.length > 0 && (
          <div className="composer-geohits" role="listbox">
            {geoHits.slice(0, 6).map((h) => (
              <button key={`${h.type}-${h.id}`} onClick={() => applyGeoHit(h)}>
                <span className="oi-body-sm" style={{ fontWeight: 600 }}>{h.name}</span>
                <span className="oi-caption">{h.path.join(' · ')}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {geoQuery.trim().length >= 2 && geoHits.length === 0 && (
        <p className="oi-caption">
          {geoSearching ? 'Searching places…' : `No places match “${geoQuery.trim()}” — check the spelling or browse below.`}
        </p>
      )}
      {!geoQuery && recentGeo.length > 0 && (
        <div className="oi-field">
          <span className="oi-field__label">Recent</span>
          <div className="composer-types">
            {recentGeo.map((h) => (
              <button key={`${h.type}-${h.id}`} className="oi-chip"
                onClick={() => applyGeoHit(h)}><IPin size={13} /> {h.name}</button>
            ))}
          </div>
        </div>
      )}
      <button className="oi-suggest" onClick={() => setBrowseOpen((b) => !b)}>
        {browseOpen ? 'Hide the full location picker' : 'Or browse country → region → city…'}
      </button>
      {!(draft.localityId || draft.adminAreaId || draft.landmarkId || (draft.lng && draft.lat)) && (
        <p className="oi-caption" style={{ color: 'var(--oi-accent-secondary)' }}>
          Pick a place from the results or the picker — Continue unlocks once a location is set.
        </p>
      )}
      {browseOpen && (
        <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
          <Select
            label="Country" placeholder="Select country"
            options={countries.map((c) => ({ value: c.id, label: `${flagEmoji(c.iso2)} ${c.name}`.trim() }))}
            value={draft.countryId}
            onChange={(e) => {
              const c = countries.find((x) => x.id === e.target.value);
              setDraft((d) => {
                const next = { ...d, countryId: e.target.value, countryName: c?.name ?? '', countryIso2: c?.iso2 ?? '',
                  adminAreaId: '', localityId: '', landmarkId: '', areaName: '', localityName: '', landmarkName: '' };
                mirrorLocal(next, step, draftId);
                return next;
              });
              scheduleSave();
            }}
          />
          <Select
            label="State or region"
            placeholder={areas.length ? 'Select area' : 'No subdivisions for this country'}
            options={areas.map((a) => ({ value: a.id, label: a.name }))}
            value={draft.adminAreaId}
            onChange={(e) => {
              const a = areas.find((x) => x.id === e.target.value);
              setDraft((d) => {
                const next = { ...d, adminAreaId: e.target.value, areaName: a?.name ?? '', localityId: '', landmarkId: '', localityName: '', landmarkName: '' };
                mirrorLocal(next, step, draftId);
                return next;
              });
              scheduleSave();
            }}
          />
          <Select
            label="City or locality"
            placeholder={localities.length ? 'Select locality' : 'Optional — search or skip'}
            options={localities.map((l) => ({ value: l.id, label: l.name }))}
            value={draft.localityId}
            onChange={(e) => {
              const l = localities.find((x) => x.id === e.target.value);
              setDraft((d) => {
                const next = { ...d, localityId: e.target.value, localityName: l?.name ?? '', landmarkId: '', landmarkName: '' };
                mirrorLocal(next, step, draftId);
                return next;
              });
              scheduleSave();
            }}
          />
          {landmarks.length > 0 && (
            <Select
              label="Landmark (optional)" placeholder="None"
              options={[{ value: '', label: 'None' }, ...landmarks.map((l) => ({ value: l.id, label: l.name }))]}
              value={draft.landmarkId}
              onChange={(e) => {
                const l = landmarks.find((x) => x.id === e.target.value);
                setDraft((d) => {
                  const next = { ...d, landmarkId: e.target.value, landmarkName: l?.name ?? '' };
                  mirrorLocal(next, step, draftId);
                  return next;
                });
                scheduleSave();
              }}
            />
          )}
        </div>
      )}
      <div className="oi-field">
        <span className="oi-field__label">How precise should the location be?</span>
        <div className="composer-types">
          <button className={`oi-chip${!preciseOpen ? ' oi-chip--active' : ''}`} onClick={() => setPreciseOpen(false)}>
            The area is enough
          </button>
          <button className={`oi-chip${preciseOpen ? ' oi-chip--active' : ''}`} onClick={() => setPreciseOpen(true)}>
            I can give an exact spot
          </button>
        </div>
      </div>
      {preciseOpen && (
        <>
          <input
            className="oi-input" placeholder="Street or address (optional — stays restricted)"
            maxLength={300} value={draft.addressText}
            onChange={(e) => set('addressText', e.target.value)}
          />
          <div className="oi-row" style={{ gap: 8 }}>
            <input className="oi-input" placeholder="Longitude (optional)" value={draft.lng}
              onChange={(e) => set('lng', e.target.value)} />
            <input className="oi-input" placeholder="Latitude (optional)" value={draft.lat}
              onChange={(e) => set('lat', e.target.value)} />
          </div>
        </>
      )}
      <div className="oi-field">
        <span className="oi-field__label">When did this happen?</span>
        <div className="oi-row" style={{ gap: 8 }}>
          <input type="date" className="oi-input" value={evDate} max={(() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; })()}
            aria-label="Date" onChange={(e) => setEventDate(e.target.value)} />
          <input type="time" className="oi-input" value={evTime}
            aria-label="Time (optional)" onChange={(e) => setEventTime(e.target.value)} />
        </div>
      </div>
    </div>,

    // 2 — What it concerns ---------------------------------------------------------
    <div key="2" className="composer-step oi-stagger">
      <h2 className="composer-hero">What does it concern?</h2>
      {sug?.classification.category && !dismissed.has('category') && (
        <button
          className="oi-suggest"
          onClick={() => {
            setDraft((d) => ({
              ...d,
              categoryId: sug.classification.category!.id,
              subcategoryId: sug.classification.subcategories[0]?.id ?? '',
            }));
            dismiss('category');
          }}
        >
          <span className="oi-suggest__tag">
            AI suggestion · {Math.round(sug.classification.confidence * 100)}%
          </span>
          {sug.classification.category.label}
          {sug.classification.subcategories[0] ? ` → ${sug.classification.subcategories[0].label}` : ''}
          <span className="oi-suggest__dismiss" onClick={(e) => { e.stopPropagation(); dismiss('category'); }}><IX size={12} /></span>
        </button>
      )}
      <CategorySelector
        categories={categoryOptions}
        value={{ category: draft.categoryId, subcategory: draft.subcategoryId }}
        onChange={(v) => setDraft((d) => ({ ...d, categoryId: v.category ?? '', subcategoryId: v.subcategory ?? '' }))}
      />
    </div>,

    // 3 — Media -------------------------------------------------------------------
    <div key="3" className="composer-step oi-stagger">
      <h2 className="composer-hero">Got photos or video?</h2>
      <p className="oi-caption">Add a photo or video to support your report — optional, always helps.</p>
      <div
        className={`composer-dropzone${dragOver ? ' composer-dropzone--over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); Array.from(e.dataTransfer.files).forEach(attach); }}
        onClick={() => fileInput.current?.click()}
      >
        <span className="composer-dropzone__icon" aria-hidden="true"><ICamera size={26} /></span>
        <span className="oi-body-sm" style={{ fontWeight: 600 }}>Drop files or tap to add</span>
        <span className="oi-caption">Photos · video · audio — verified server-side</span>
      </div>
      <input
        ref={fileInput} type="file" multiple hidden accept="image/*,video/*,audio/*"
        onChange={(e) => { Array.from(e.target.files ?? []).forEach(attach); e.target.value = ''; }}
      />
      <div className="oi-stack" style={{ gap: 8 }}>
        {media.map((m, i) => (
          <div key={i} className="composer-media">
            {m.previewUrl
              ? <img className="composer-media__thumb" src={m.previewUrl} alt="" />
              : <span className="composer-media__thumb composer-media__thumb--icon">{m.name.match(/\.(mp4|mov|webm)$/i) ? <IClips size={18} /> : <IMic size={18} />}</span>}
            <div className="composer-media__info">
              <span className="oi-body-sm composer-media__name">
                {m.name}
                {m.optimized && <span className="oi-caption" style={{ color: 'var(--oi-accent-primary)' }}> · optimised</span>}
              </span>
              {m.status === 'uploading' && (
                <span className="composer-media__bar">
                  <span style={{ width: `${m.progress}%` }} />
                </span>
              )}
            </div>
            <span style={{ display: 'inline-flex', alignItems: 'center' }} className={`oi-caption composer-media__status${m.status === 'failed' ? ' composer-media__status--failed' : ''}`}>
              {m.status === 'failed' ? (m.error ?? 'failed')
                : m.status === 'ready' ? <ICheck size={14} strokeWidth={2.2} />
                : m.status === 'uploading' ? `${m.progress}%`
                : m.status === 'optimizing' ? 'optimizing…'
                : `${m.status}…`}
            </span>
            <button
              className="composer-media__remove" aria-label={m.status === 'uploading' || m.status === 'optimizing' ? 'Cancel upload' : 'Remove'}
              onClick={() => {
                m.handle?.cancel();
                setMedia((ms) => ms.filter((x) => x !== m));
              }}
            ><IX size={12} /></button>
          </div>
        ))}
      </div>
    </div>,

    // 4 — Review -------------------------------------------------------------------
    <div key="4" className="composer-step oi-stagger">
      <h2 className="composer-hero">Ready to publish?</h2>
      {sug && sug.relatedIncidents.length > 0 && !dismissed.has('incidents') && (
        <div className="oi-suggest oi-suggest--block">
          <div className="oi-row" style={{ justifyContent: 'space-between' }}>
            <span className="oi-suggest__tag">Possibly part of an ongoing situation</span>
            <span className="oi-suggest__dismiss" onClick={() => dismiss('incidents')}><IX size={12} /></span>
          </div>
          {sug.relatedIncidents.map((i) => (
            <div key={i.id} className="oi-caption" style={{ marginTop: 6 }}>
              {i.country ? flagEmoji(i.country.iso2) + ' ' : ''}{i.title} · {i.publicRef} · {i._count.reports} reports
            </div>
          ))}
          <p className="oi-caption" style={{ marginTop: 8, opacity: 0.75 }}>
            Publishing still works — reviewers may link your report to one of these.
          </p>
        </div>
      )}
      <div className="oi-surface composer-review">
        <p className="composer-crumb">{flagEmoji(draft.countryIso2)} {geoSummary || 'Location not set'}</p>
        {draft.title && <p className="oi-title-sm" style={{ marginTop: 6 }}>{draft.title}</p>}
        <p className="oi-body" style={{ marginTop: 'var(--oi-space-3)' }}>{draft.description}</p>
        <p className="oi-caption" style={{ marginTop: 'var(--oi-space-3)' }}>
          {REPORT_TYPES.find((t) => t.value === draft.reportType)?.label} ·{' '}
          {categories.find((c) => c.id === draft.categoryId)?.label ?? 'Uncategorized'} ·{' '}
          {readyMedia.length} media · {draft.anonymous ? 'Anonymous' : 'Under your name'}
        </p>
      </div>
      {publishFailures.map((f, i) => (
        <p key={i} className="oi-caption" style={{ color: 'var(--oi-danger)', display: 'flex', alignItems: 'center', gap: 5 }}><IX size={11} /> {f}</p>
      ))}
      <p className="oi-caption">
        Publishing starts verification — the community and automated checks support your report.
      </p>
    </div>,

    // 5 — Published / queued ---------------------------------------------------------
    queued ? (
      <div key="5q" className="composer-step composer-done">
        <span className="composer-done__check" aria-hidden="true" style={{ display: 'inline-flex' }}><IInbox size={28} /></span>
        <h2 className="composer-hero" style={{ textAlign: 'center' }}>
          {queued.status === 'failed' ? 'Saved — needs attention' : 'Saved on this device'}
        </h2>
        <p className="oi-caption" style={{ textAlign: 'center', maxWidth: 340 }}>
          {queued.status === 'failed'
            ? (queued.error ? friendlyError(queued.error, 'We couldn\u2019t send this report.') : 'Couldn\u2019t send — you can retry from Saved reports.')
            : queued.status === 'uploading'
              ? 'Uploading your report now…'
              : 'Your report is saved. We\u2019ll send it when you\u2019re back online.'}
        </p>
        {queued.mediaNames.length > 0 && (
          <p className="oi-caption" style={{ textAlign: 'center' }}>
            {queued.mediaNames.length} attachment{queued.mediaNames.length > 1 ? 's' : ''} queued
            {queued.mediaKeys.length < queued.mediaNames.length ? ' (some couldn\u2019t be stored)' : ''}
          </p>
        )}
        <p className="oi-caption" style={{ textAlign: 'center', opacity: 0.7 }}>
          Status: {queued.status === 'queued' ? 'Waiting to upload' : queued.status}
        </p>
        <div className="oi-row" style={{ gap: 8, justifyContent: 'center', marginTop: 8 }}>
          <Button variant="secondary" onClick={() => router.push('/')}>Back to feed</Button>
        </div>
      </div>
    ) : (
      <div key="5" className="composer-step composer-done">
        <span className="composer-done__ring" aria-hidden="true" />
        <span className="composer-done__check oi-pop" aria-hidden="true" style={{ display: 'inline-flex' }}><ICheckCircle size={28} /></span>
        <h2 className="composer-hero" style={{ textAlign: 'center' }}>{say.published}</h2>
        <p className="composer-done__ref">{published?.publicRef}</p>
        <p className="oi-caption" style={{ textAlign: 'center', maxWidth: 320 }}>
          It's live as unverified — independent confirmations will update its status.
        </p>
        <div className="oi-row" style={{ gap: 8, justifyContent: 'center', marginTop: 8 }}>
          {published?.id && <Button onClick={() => router.push(`/intel/${published.id}`)}>View report</Button>}
          <Button variant="secondary" onClick={() => router.push('/')}>Back to feed</Button>
        </div>
      </div>
    ),
  ];

  return (
    <div className="composer-stage">
      <div className="composer-card oi-glass--floating">
        <header className="composer-head">
          <div>
            <h1 className="composer-head__title">Report</h1>
            <p className="oi-caption">
              {step < STEPS.length ? `Step ${step + 1} of ${STEPS.length} — ${STEPS[step]}` : 'Published'}
            </p>
          </div>
          <div className="oi-row" style={{ gap: 10, alignItems: 'center' }}>
            <span className="oi-caption" aria-live="polite">
              {saveState === 'saving' && 'Saving draft…'}
              {saveState === 'saved' && 'Draft saved'}
              {saveState === 'restored' && 'Draft restored'}
              {saveState === 'error' && 'Save failed — retrying'}
            </span>
            <Button variant="ghost" onClick={() => router.back()}>Close</Button>
          </div>
        </header>
        <div className="composer-progress" role="progressbar" aria-valuenow={step + 1} aria-valuemax={STEPS.length}>
          {STEPS.map((s, i) => (
            <span key={s} className={i <= step ? 'on' : ''} />
          ))}
        </div>
        <div className="composer-body">{stepBody[step]}</div>
        {step < STEPS.length && (
          <footer className="composer-foot">
            {step > 0 ? (
              <Button variant="ghost" onClick={back} disabled={submitting}>← Back</Button>
            ) : <span />}
            <Button
              onClick={() => void persist().then(next)}
              disabled={!canNext || submitting}
              loading={submitting}
              iconRight={step === STEPS.length - 1 ? undefined : '→'}
            >
              {step === STEPS.length - 1 ? 'Publish report' : 'Continue'}
            </Button>
          </footer>
        )}
      </div>
    </div>
  );
}
