'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../../../../lib/api';

interface GeoOption { id: string; name: string }
interface Category { id: string; key: string; label: string }

/**
 * Go Live — title → category → geography → privacy → start.
 * Location precision is the broadcaster's choice; exact GPS is never
 * mandatory (HIDDEN shares nothing at all).
 */
export default function GoLivePage() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [countryId, setCountryId] = useState('');
  const [countries, setCountries] = useState<{ id: string; name: string; iso2: string }[]>([]);
  const [areas, setAreas] = useState<GeoOption[]>([]);
  const [adminAreaId, setAdminAreaId] = useState('');
  const [localities, setLocalities] = useState<GeoOption[]>([]);
  const [localityId, setLocalityId] = useState('');
  const [precision, setPrecision] = useState<'HIDDEN' | 'AREA' | 'LOCALITY' | 'EXACT'>('LOCALITY');
  const [access, setAccess] = useState<'PUBLIC' | 'AUTHENTICATED' | 'VERIFIED_ONLY'>('PUBLIC');
  const [anonymous, setAnonymous] = useState(false);
  const [recording, setRecording] = useState(true);
  const [allowReplay, setAllowReplay] = useState(true);
  const [linkedReportId, setLinkedReportId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.get<Category[]>('/v1/categories').then((r) => {
      if (r.ok) setCategories(Array.isArray(r.data) ? r.data : []);
    });
    void api.get<{ items: { id: string; name: string; iso2: string }[] }>('/v1/geography/countries?limit=300')
      .then((r) => { if (r.ok) setCountries(r.data?.items ?? (r.data as never) ?? []); });
  }, []);

  useEffect(() => {
    if (!countryId) { setAreas([]); setAdminAreaId(''); return; }
    void api.get<{ items: GeoOption[] }>(`/v1/geography/countries/${countryId}/admin-areas?limit=100`)
      .then((r) => { if (r.ok) setAreas(r.data?.items ?? (r.data as never) ?? []); });
  }, [countryId]);

  useEffect(() => {
    if (!adminAreaId) { setLocalities([]); setLocalityId(''); return; }
    void api.get<{ items: GeoOption[] }>(`/v1/geography/admin-areas/${adminAreaId}/localities?limit=200`)
      .then((r) => { if (r.ok) setLocalities(r.data?.items ?? (r.data as never) ?? []); });
  }, [adminAreaId]);

  const start = async () => {
    setBusy(true); setError(null);
    let coords: { lat?: number; lng?: number } = {};
    if (precision !== 'HIDDEN') {
      // Broadcaster shares the *display* point; device GPS only when EXACT.
      if (precision === 'EXACT' && navigator.geolocation) {
        coords = await new Promise((resolve) =>
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
            () => resolve({}), { timeout: 5000 },
          ));
      } else {
        const geoId = localityId ?? adminAreaId ?? countryId;
        const geoType = localityId ? 'localities' : adminAreaId ? 'admin-areas' : 'countries';
        const rp = await api.get<{ lat: number; lng: number }>(
          `/v1/geography/${geoType}/${geoId}/representative-point`);
        if (rp.ok && rp.data) coords = { lat: rp.data.lat, lng: rp.data.lng };
      }
    }
    const res = await api.post<{ id: string }>('/v1/live', {
      title: title.trim(),
      description: description.trim() || undefined,
      categoryId: categoryId || undefined,
      countryId,
      adminAreaId: adminAreaId || undefined,
      localityId: localityId || undefined,
      ...coords,
      precision, access,
      anonymousDisplay: anonymous,
      recordingEnabled: recording,
      allowReplay,
      linkedReportId: linkedReportId.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok || !res.data) { setError(res.error ?? 'Could not start'); return; }
    router.push(`/live/${res.data.id}?host=1`);
  };

  return (
    <div className="clips-form">
      <h1>Go Live</h1>

      <label>Broadcast title *</label>
      <input type="text" value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)}
        placeholder="What is happening?" />

      <label>Description</label>
      <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />

      <label>Category</label>
      <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
        <option value="">Uncategorized</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>

      <label>Country *</label>
      <select value={countryId} onChange={(e) => setCountryId(e.target.value)}>
        <option value="">Choose a country…</option>
        {countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>

      <label>State / region</label>
      <select value={adminAreaId} onChange={(e) => setAdminAreaId(e.target.value)}>
        <option value="">Whole country</option>
        {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>

      {localities.length > 0 && (<>
        <label>Locality</label>
        <select value={localityId} onChange={(e) => setLocalityId(e.target.value)}>
          <option value="">Whole region</option>
          {localities.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </>)}

      <label>Location precision</label>
      <select value={precision} onChange={(e) => setPrecision(e.target.value as never)}>
        <option value="HIDDEN">Hidden — no location shown</option>
        <option value="AREA">Area — ~50 km grid</option>
        <option value="LOCALITY">Locality — ~1 km grid (default)</option>
        <option value="EXACT">Exact — your device GPS</option>
      </select>
      <p className="clip-dim" style={{ fontSize: 12 }}>
        Exact GPS is never required. Viewers only ever see the precision you choose.
      </p>

      <label>Who can watch</label>
      <select value={access} onChange={(e) => setAccess(e.target.value as never)}>
        <option value="PUBLIC">Public — anyone</option>
        <option value="AUTHENTICATED">Signed-in users only</option>
        <option value="VERIFIED_ONLY">Verified correspondents only</option>
      </select>

      <label>Link an Intel Report (optional)</label>
      <input type="text" value={linkedReportId} onChange={(e) => setLinkedReportId(e.target.value)}
        placeholder="OI-2026-0001 or report id" />

      <div className="live-privacy">
        <label className="live-check">
          <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
          Broadcast anonymously — hide my identity from viewers
        </label>
        <label className="live-check">
          <input type="checkbox" checked={recording} onChange={(e) => setRecording(e.target.checked)} />
          Record this broadcast
        </label>
        <label className="live-check">
          <input type="checkbox" checked={allowReplay} onChange={(e) => setAllowReplay(e.target.checked)} />
          Allow replay after ending
        </label>
      </div>

      {error && <p className="clip-dim" style={{ color: '#f87171' }}>{error}</p>}
      <button className="primary" disabled={busy || !title.trim() || !countryId} onClick={start}>
        {busy ? 'Starting…' : '● Start broadcasting'}
      </button>
    </div>
  );
}
