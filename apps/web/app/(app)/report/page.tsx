'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, CategorySelector, LocationHeader, Select } from '@our-intel/ui';
import type { CategoryKey } from '@our-intel/design-tokens';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';

const STEPS = [
  'Describe', 'Country', 'Area', 'Category', 'Evidence', 'Location', 'Review', 'Done',
] as const;

const REPORT_TYPES = [
  { value: 'OBSERVATION', label: 'Observation — something you saw or heard' },
  { value: 'INCIDENT', label: 'Incident — an event in progress or just happened' },
  { value: 'ANNOUNCEMENT', label: 'Announcement — official or community notice' },
  { value: 'INTELLIGENCE', label: 'Intelligence — analyzed or sourced insight' },
  { value: 'REQUEST', label: 'Request — asking the community for information' },
];

interface GeoOption { id: string; name: string; kind?: string }
interface Category { id: string; key: string; label: string; subcategories: { id: string; key: string; label: string }[] }
interface MediaItem {
  mediaId?: string; name: string; status: 'signing' | 'uploading' | 'processing' | 'ready' | 'failed';
  url?: string; error?: string;
}

/**
 * Intel composer — fully wired to the API:
 *  - drafts autosave server-side (POST /intel/drafts → PATCH) so work
 *    survives crashes and cross-device resume
 *  - geography drives country → area → locality → landmark selection
 *  - media goes direct-to-storage via presigned URLs (server validates
 *    type/size; the worker verifies magic bytes)
 *  - publish hits the server-side validation gate and surfaces failures
 */
export default function ReportPage() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [published, setPublished] = useState<{ id: string; publicRef: string } | null>(null);
  const [publishFailures, setPublishFailures] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const [draft, setDraft] = useState({
    description: '', title: '', anonymous: false, reportType: 'OBSERVATION',
    countryId: '', adminAreaId: '', localityId: '', landmarkId: '',
    addressText: '', eventAt: '', lng: '', lat: '',
    categoryId: '', subcategoryId: '',
    countryName: '', areaName: '', localityName: '',
  });
  const [media, setMedia] = useState<MediaItem[]>([]);

  // --- taxonomy + geography data -------------------------------------------
  const [countries, setCountries] = useState<GeoOption[]>([]);
  const [countryQuery, setCountryQuery] = useState('');
  const [areas, setAreas] = useState<GeoOption[]>([]);
  const [localities, setLocalities] = useState<GeoOption[]>([]);
  const [landmarks, setLandmarks] = useState<GeoOption[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  useEffect(() => {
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

  // --- server draft autosave -------------------------------------------------
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fieldsRef = useRef(draft);
  fieldsRef.current = draft;

  const persist = useCallback(async () => {
    const d = fieldsRef.current;
    if (!d.description.trim() && !d.title.trim()) return; // nothing worth saving yet
    setSaveState('saving');
    const body = {
      reportType: d.reportType, title: d.title || undefined, description: d.description || undefined,
      countryId: d.countryId || undefined, adminAreaId: d.adminAreaId || undefined,
      localityId: d.localityId || undefined, landmarkId: d.landmarkId || undefined,
      addressText: d.addressText || undefined, eventAt: d.eventAt || undefined,
      lng: d.lng ? Number(d.lng) : undefined, lat: d.lat ? Number(d.lat) : undefined,
      categoryId: d.categoryId || undefined, subcategoryId: d.subcategoryId || undefined,
      anonymousDisplay: d.anonymous,
    };
    const res = draftId
      ? await api.patch<{ id: string }>(`/v1/intel/${draftId}`, body)
      : await api.post<{ id: string }>('/v1/intel/drafts', body);
    if (res.ok) {
      if (!draftId && res.data?.id) setDraftId(res.data.id);
      setSaveState('saved');
    } else {
      setSaveState('error');
    }
  }, [draftId]);

  const scheduleSave = useCallback(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void persist(), 900);
  }, [persist]);

  const set = <K extends keyof typeof draft>(k: K, v: (typeof draft)[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    scheduleSave();
  };

  // --- media: sign → PUT direct → complete -----------------------------------
  const kindFor = (type: string) =>
    type.startsWith('image/') ? 'IMAGE' : type.startsWith('video/') ? 'VIDEO' : type.startsWith('audio/') ? 'AUDIO' : null;

  const attach = async (file: File) => {
    const kind = kindFor(file.type);
    const item: MediaItem = { name: file.name, status: 'signing' };
    setMedia((m) => [...m, item]);
    const mark = (patch: Partial<MediaItem>) =>
      setMedia((m) => m.map((x) => (x === item || x.name === item.name && x.status === item.status ? { ...x, ...patch } : x)));

    if (!kind) return mark({ status: 'failed', error: 'Unsupported file type' });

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

    const sign = await api.post<{ mediaId: string; url: string; headers: Record<string, string> }>(
      `/v1/intel/${reportId}/media/sign`,
      { kind, contentType: file.type, byteSize: file.size },
    );
    if (!sign.ok || !sign.data) return mark({ status: 'failed', error: sign.error });
    mark({ status: 'uploading', mediaId: sign.data.mediaId });
    const put = await fetch(sign.data.url, { method: 'PUT', headers: sign.data.headers, body: file });
    if (!put.ok) return mark({ status: 'failed', error: `Upload failed (${put.status})` });
    mark({ status: 'processing' });
    const done = await api.post(`/v1/intel/${reportId}/media/${sign.data.mediaId}/complete`);
    mark(done.ok ? { status: 'ready' } : { status: 'failed', error: done.error });
  };

  // --- publish ----------------------------------------------------------------
  const canNext =
    step === 0 ? draft.description.trim().length >= 20
    : step === 1 ? !!draft.countryId
    : step === 2 ? !!draft.adminAreaId || !!draft.localityId || !!(draft.lng && draft.lat)
    : step === 3 ? !!draft.categoryId
    : true;

  const next = async () => {
    if (step === STEPS.length - 2) {
      setSubmitting(true);
      setPublishFailures([]);
      await persist();
      const res = await api.post<{ id: string; publicRef: string; failures?: string[] }>(
        `/v1/intel/${draftId}/publish`,
      );
      setSubmitting(false);
      if (!res.ok) {
        setPublishFailures([res.error ?? 'Publication failed — draft preserved']);
        return; // stay on review; nothing lost
      }
      setPublished({ id: res.data!.id, publicRef: res.data!.publicRef });
    }
    setStep((s) => s + 1);
  };

  const categoryOptions = categories.map((c) => ({
    key: c.id as CategoryKey,
    label: c.label,
    subcategories: c.subcategories.map((s) => ({ value: s.id, label: s.label })),
  }));

  const filteredCountries = countries.filter((c) =>
    c.name.toLowerCase().includes(countryQuery.toLowerCase()),
  );

  const stepBody = [
    // 0 — Describe
    <div key="0" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <input
        className="oi-input" placeholder="Headline (optional)" maxLength={200}
        value={draft.title} onChange={(e) => set('title', e.target.value)}
      />
      <textarea
        className="oi-input" rows={6} maxLength={2000}
        placeholder="What happened? Facts only — what you saw, heard, or can verify."
        value={draft.description}
        onChange={(e) => set('description', e.target.value)}
        style={{ resize: 'vertical', fontFamily: 'inherit' }}
      />
      <Select
        label="Report type" options={REPORT_TYPES}
        value={draft.reportType} onChange={(e) => set('reportType', e.target.value)}
      />
      <label className="oi-body-sm" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={draft.anonymous} onChange={(e) => set('anonymous', e.target.checked)} />
        Report anonymously — your identity stays hidden from the public
      </label>
    </div>,
    // 1 — Country
    <div key="1" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <input
        className="oi-input" placeholder="Search countries…"
        value={countryQuery} onChange={(e) => setCountryQuery(e.target.value)}
      />
      <div className="oi-stack" style={{ maxHeight: 320, overflowY: 'auto', gap: 2 }}>
        {filteredCountries.slice(0, 40).map((c) => (
          <button
            key={c.id}
            className={`oi-chip${draft.countryId === c.id ? ' oi-chip--active' : ''}`}
            style={{ textAlign: 'left', width: '100%' }}
            onClick={() =>
              setDraft((d) => ({
                ...d, countryId: c.id, countryName: c.name,
                adminAreaId: '', localityId: '', landmarkId: '', areaName: '', localityName: '',
              }))
            }
          >
            {c.name}
          </button>
        ))}
        {filteredCountries.length === 0 && <p className="oi-caption">No matches.</p>}
      </div>
      {draft.countryName && <p className="oi-caption">Selected: {draft.countryName}</p>}
    </div>,
    // 2 — Area
    <div key="2" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <Select
        label="State / region"
        placeholder={areas.length ? 'Select area' : 'No subdivisions for this country'}
        options={areas.map((a) => ({ value: a.id, label: a.name }))}
        value={draft.adminAreaId}
        onChange={(e) => {
          const a = areas.find((x) => x.id === e.target.value);
          setDraft((d) => ({ ...d, adminAreaId: e.target.value, areaName: a?.name ?? '', localityId: '', landmarkId: '', localityName: '' }));
        }}
      />
      <Select
        label="City / locality"
        placeholder={localities.length ? 'Select locality' : 'Optional — search or skip'}
        options={localities.map((l) => ({ value: l.id, label: l.name }))}
        value={draft.localityId}
        onChange={(e) => {
          const l = localities.find((x) => x.id === e.target.value);
          setDraft((d) => ({ ...d, localityId: e.target.value, localityName: l?.name ?? '', landmarkId: '' }));
        }}
      />
      {landmarks.length > 0 && (
        <Select
          label="Landmark (optional)" placeholder="None"
          options={[{ value: '', label: 'None' }, ...landmarks.map((l) => ({ value: l.id, label: l.name }))]}
          value={draft.landmarkId}
          onChange={(e) => set('landmarkId', e.target.value)}
        />
      )}
      <input
        className="oi-input" placeholder="Street / address (optional — precise, stays restricted)"
        maxLength={300} value={draft.addressText}
        onChange={(e) => set('addressText', e.target.value)}
      />
    </div>,
    // 3 — Category
    <div key="3">
      <CategorySelector
        categories={categoryOptions}
        value={{ category: draft.categoryId, subcategory: draft.subcategoryId }}
        onChange={(v) => setDraft((d) => ({ ...d, categoryId: v.category ?? '', subcategoryId: v.subcategory ?? '' }))}
      />
    </div>,
    // 4 — Evidence
    <div key="4" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <p className="oi-body-sm oi-text-secondary">
        Photos, short video or audio. Files upload directly to storage and are verified
        server-side — originals are preserved.
      </p>
      <input
        type="file" multiple accept="image/*,video/*,audio/*"
        onChange={(e) => Array.from(e.target.files ?? []).forEach(attach)}
      />
      <div className="oi-stack" style={{ gap: 6 }}>
        {media.map((m, i) => (
          <div key={i} className="oi-row" style={{ justifyContent: 'space-between' }}>
            <span className="oi-body-sm">{m.name}</span>
            <span className="oi-caption">
              {m.status === 'failed' ? `✗ ${m.error ?? 'failed'}` : m.status === 'ready' ? '✓ attached' : `${m.status}…`}
            </span>
          </div>
        ))}
      </div>
    </div>,
    // 5 — Location confirm + optional coordinates/event time
    <div key="5" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <p className="oi-body-sm oi-text-secondary">
        Your report pins to {draft.localityName || draft.areaName || draft.countryName || 'the selected area'}.
        Exact GPS is optional — it stays restricted.
      </p>
      <div className="oi-row" style={{ gap: 8 }}>
        <input className="oi-input" placeholder="Longitude (optional)" value={draft.lng}
          onChange={(e) => set('lng', e.target.value)} />
        <input className="oi-input" placeholder="Latitude (optional)" value={draft.lat}
          onChange={(e) => set('lat', e.target.value)} />
      </div>
      <label className="oi-body-sm">
        When did this happen?{' '}
        <input type="datetime-local" className="oi-input" value={draft.eventAt}
          onChange={(e) => set('eventAt', e.target.value)} />
      </label>
    </div>,
    // 6 — Review
    <div key="6" className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <div className="oi-surface" style={{ borderRadius: 'var(--oi-radius-md)', padding: 'var(--oi-space-5)' }}>
        <LocationHeader
          countryCode={draft.countryName.slice(0, 2).toUpperCase() || 'UN'}
          country={draft.countryName || 'UNKNOWN'}
          region={[draft.areaName, draft.localityName].filter(Boolean).join(' · ')}
          category={draft.categoryId
            ? { key: 'general' as CategoryKey, label: categories.find((c) => c.id === draft.categoryId)?.label ?? '' }
            : undefined}
        />
        {draft.title && <p className="oi-title-sm" style={{ marginTop: 8 }}>{draft.title}</p>}
        <p className="oi-body" style={{ marginTop: 'var(--oi-space-4)' }}>{draft.description || '(no description)'}</p>
        <p className="oi-caption" style={{ marginTop: 'var(--oi-space-3)' }}>
          {draft.reportType} · {media.filter((m) => m.status === 'ready').length} media ·{' '}
          {draft.anonymous ? 'Anonymous' : 'Under your name'}
        </p>
      </div>
      {publishFailures.map((f, i) => (
        <p key={i} className="oi-caption" style={{ color: 'var(--oi-danger)' }}>✗ {f}</p>
      ))}
      <p className="oi-caption">
        Publishing starts verification — the community and automated checks corroborate your report.
      </p>
    </div>,
    // 7 — Done
    <div key="7" className="oi-empty">
      <span className="oi-empty__icon" aria-hidden="true">✓</span>
      <h3 className="oi-empty__title">Report published</h3>
      <p className="oi-empty__body">
        {published?.publicRef} is live and unverified — corroboration updates its status.
      </p>
      <div className="oi-row" style={{ gap: 8, justifyContent: 'center' }}>
        {published && <Button onClick={() => router.push(`/intel/${published.id}`)}>View report</Button>}
        <Button variant="secondary" onClick={() => router.push('/')}>Back to feed</Button>
      </div>
    </div>,
  ];

  return (
    <ScreenStub
      title={`Report — ${STEPS[step]}`}
      purpose="Create a verified, geo-located field report."
      actions={
        <div className="oi-row" style={{ gap: 8, alignItems: 'center' }}>
          <span className="oi-caption" aria-live="polite">
            {saveState === 'saving' && 'Saving draft…'}
            {saveState === 'saved' && 'Draft saved'}
            {saveState === 'error' && 'Draft save failed — retrying on next change'}
          </span>
          <Button variant="ghost" onClick={() => router.back()}>Close</Button>
        </div>
      }
    >
      <div className="oi-row" style={{ gap: 4 }}>
        {STEPS.map((s, i) => (
          <span key={s} style={{
            flex: 1, height: 3, borderRadius: 2,
            background: i <= step ? 'var(--oi-accent-primary)' : 'var(--oi-border-subtle)',
          }} />
        ))}
      </div>
      <div style={{ margin: 'var(--oi-space-6) 0' }}>{stepBody[step]}</div>
      {step < STEPS.length - 1 && (
        <div className="oi-row" style={{ justifyContent: 'space-between' }}>
          {step > 0 ? (
            <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={submitting}>Back</Button>
          ) : <span />}
          <Button
            onClick={() => void persist().then(next)}
            disabled={!canNext || submitting}
            loading={submitting}
            iconRight={step === STEPS.length - 2 ? undefined : '→'}
          >
            {step === STEPS.length - 2 ? 'Publish report' : 'Continue'}
          </Button>
        </div>
      )}
    </ScreenStub>
  );
}
