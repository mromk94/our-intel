'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../../../../lib/api';

interface GeoOption { id: string; name: string }
interface Category { id: string; key: string; label: string }
interface ReportOption { id: string; publicRef: string; title: string | null }

const MAX_SEC = 60;

export default function NewShortPage() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(MAX_SEC);

  const [description, setDescription] = useState('');
  const [countries, setCountries] = useState<GeoOption[]>([]);
  const [areas, setAreas] = useState<GeoOption[]>([]);
  const [localities, setLocalities] = useState<GeoOption[]>([]);
  const [countryId, setCountryId] = useState('');
  const [adminAreaId, setAdminAreaId] = useState('');
  const [localityId, setLocalityId] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [linkedRef, setLinkedRef] = useState('');
  const [linkedReports, setLinkedReports] = useState<ReportOption[]>([]);
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.get<GeoOption[]>('/v1/geography/countries').then((r) => {
      if (r.ok) setCountries((r.data as unknown as { items: GeoOption[] }).items ?? (r.data as unknown as GeoOption[]) ?? []);
    });
    void api.get<Category[]>('/v1/categories').then((r) => {
      if (r.ok) setCategories((r.data as unknown as { items: Category[] }).items ?? (r.data as unknown as Category[]) ?? []);
    });
  }, []);

  useEffect(() => {
    setAdminAreaId(''); setLocalityId(''); setAreas([]); setLocalities([]);
    if (!countryId) return;
    void api.get<{ items?: GeoOption[] } | GeoOption[]>(`/v1/geography/countries/${countryId}/admin-areas`).then((r) => {
      if (r.ok) setAreas((r.data as { items?: GeoOption[] }).items ?? (r.data as GeoOption[]) ?? []);
    });
  }, [countryId]);

  useEffect(() => {
    setLocalityId(''); setLocalities([]);
    if (!adminAreaId) return;
    void api.get<{ items?: GeoOption[] } | GeoOption[]>(`/v1/geography/admin-areas/${adminAreaId}/localities`).then((r) => {
      if (r.ok) setLocalities((r.data as { items?: GeoOption[] }).items ?? (r.data as GeoOption[]) ?? []);
    });
  }, [adminAreaId]);

  // Linkable reports — pull the user's own + recent published intel.
  useEffect(() => {
    void api.get<{ items: ReportOption[] }>('/v1/intel?limit=20').then((r) => {
      if (r.ok) setLinkedReports((r.data?.items ?? []).filter((x) => x.publicRef));
    });
  }, []);

  const pickFile = (f: File | null) => {
    setError(null);
    if (!f) return;
    if (!f.type.startsWith('video/')) return setError('Choose a video file');
    const url = URL.createObjectURL(f);
    setFile(f);
    setPreview(url);
  };

  const onMeta = () => {
    const d = videoRef.current?.duration ?? 0;
    setDuration(d);
    setTrimStart(0);
    setTrimEnd(Math.min(d, MAX_SEC));
  };

  // Keep the preview playing inside the trimmed window.
  const clampPreview = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.currentTime < trimStart || v.currentTime > trimEnd) v.currentTime = trimStart;
  };

  const canPublish =
    !!file && description.trim().length >= 1 && !!countryId &&
    (!!localityId || !!adminAreaId) && (trimEnd - trimStart) <= MAX_SEC;

  const publish = async () => {
    if (!file || !canPublish) return;
    setBusy(true); setError(null);

    // 1. Resolve a privacy-safe publish point — locality/area centroid,
    //    never precise GPS.
    const geo = await api.get<{ lng: number; lat: number }>(
      `/v1/geography/representative-point?${localityId ? `localityId=${localityId}` : `adminAreaId=${adminAreaId}`}`,
    );
    if (!geo.ok || !geo.data) {
      setBusy(false); setError('Choose a locality or state/region — the short needs a publish location');
      return;
    }

    const created = await api.post<{ id: string; publicRef: string }>('/v1/shorts', {
      description: description.trim(),
      countryId,
      adminAreaId: adminAreaId || undefined,
      localityId: localityId || undefined,
      categoryId: categoryId || undefined,
      linkedReportId: linkedRef || undefined,
      anonymousDisplay: anonymous,
      lng: geo.data.lng,
      lat: geo.data.lat,
    });
    if (!created.ok || !created.data) {
      setBusy(false); setError(created.error ?? 'Could not create the short');
      return;
    }
    const reportId = created.data.id;

    // 2. Sign → upload → complete (trim bounds ride along).
    const sign = await api.post<{ mediaId: string; url: string; headers: Record<string, string> }>(
      `/v1/intel/${reportId}/media/sign`,
      { kind: 'VIDEO', contentType: file.type, byteSize: file.size },
    );
    if (!sign.ok || !sign.data) { setBusy(false); setError(sign.error ?? 'Upload signing failed'); return; }
    const put = await fetch(sign.data.url, { method: 'PUT', headers: sign.data.headers, body: file });
    if (!put.ok) { setBusy(false); setError(`Upload failed (${put.status})`); return; }
    const done = await api.post(`/v1/intel/${reportId}/media/${sign.data.mediaId}/complete`, {
      trimStartSec: Math.round(trimStart * 10) / 10,
      trimEndSec: Math.round(trimEnd * 10) / 10,
    });
    setBusy(false);
    if (!done.ok) { setError(done.error ?? 'Processing kickoff failed'); return; }
    router.push(`/shorts/${created.data.publicRef}`);
  };

  return (
    <div className="shorts-form">
      <h1>New Intel Short</h1>

      <label>Video (max 60s)</label>
      <input type="file" accept="video/*" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
      {preview && (
        <>
          <video ref={videoRef} src={preview} controls muted onLoadedMetadata={onMeta} onTimeUpdate={clampPreview} />
          <div className="trim">
            <span>Trim</span>
            <input
              type="range" min={0} max={duration} step={0.1} value={trimStart}
              onChange={(e) => setTrimStart(Math.min(Number(e.target.value), trimEnd - 0.5))}
            />
            <span>{trimStart.toFixed(1)}s → {trimEnd.toFixed(1)}s ({(trimEnd - trimStart).toFixed(1)}s)</span>
            <input
              type="range" min={0} max={duration} step={0.1} value={trimEnd}
              onChange={(e) => setTrimEnd(Math.max(Number(e.target.value), trimStart + 0.5))}
            />
          </div>
          {trimEnd - trimStart > MAX_SEC ? (
            <p style={{ color: '#f87171' }}>Trimmed segment exceeds 60 seconds.</p>
          ) : null}
        </>
      )}

      <label>Description</label>
      <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What does this video show?" />

      <label>Country</label>
      <select value={countryId} onChange={(e) => setCountryId(e.target.value)}>
        <option value="">Select country…</option>
        {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>

      {areas.length > 0 && (
        <>
          <label>State / region</label>
          <select value={adminAreaId} onChange={(e) => setAdminAreaId(e.target.value)}>
            <option value="">Select…</option>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </>
      )}

      {localities.length > 0 && (
        <>
          <label>City / locality</label>
          <select value={localityId} onChange={(e) => setLocalityId(e.target.value)}>
            <option value="">Select…</option>
            {localities.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </>
      )}

      <label>Category</label>
      <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
        <option value="">Select category…</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>

      <label>Link an Intel Report (optional)</label>
      <select value={linkedRef} onChange={(e) => setLinkedRef(e.target.value)}>
        <option value="">None — standalone short</option>
        {linkedReports.map((r) => <option key={r.id} value={r.publicRef}>{r.publicRef}{r.title ? ` — ${r.title}` : ''}</option>)}
      </select>

      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
        Publish anonymously (identity hidden; staff reveal is audited)
      </label>

      {error ? <p style={{ color: '#f87171' }}>{error}</p> : null}
      <button className="primary" disabled={!canPublish || busy} onClick={() => void publish()}>
        {busy ? 'Publishing…' : 'Publish short'}
      </button>
    </div>
  );
}
