'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../lib/api';
import { ICheck, inlineIcon } from '../../../components/icons';

interface Org {
  org: {
    publicRef: string; slug: string; name: string; kind: string;
    verificationStatus: string; country: { name: string; iso2: string } | null;
    _count: { members: number };
  };
  role: string;
}

const KINDS = ['NEWSROOM', 'NGO', 'RESEARCH', 'BUSINESS', 'LOGISTICS', 'HUMANITARIAN', 'PUBLIC_INTEREST'];
const KIND_LABEL: Record<string, string> = {
  NEWSROOM: 'Newsroom', NGO: 'NGO', RESEARCH: 'Research', BUSINESS: 'Business',
  LOGISTICS: 'Logistics', HUMANITARIAN: 'Humanitarian', PUBLIC_INTEREST: 'Public interest',
};

export default function ProPage() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', kind: 'NEWSROOM', website: '', description: '' });
  const [creating, setCreating] = useState(false);

  async function load() {
    setLoading(true);
    const res = await api.get<{ data?: Org[] } | Org[]>('/v1/pro/orgs');
    if (res.ok) setOrgs((res.data as Org[]) ?? []);
    else setError(res.error ?? 'Failed to load');
    setLoading(false);
  }

  useEffect(() => { void load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    const res = await api.post<{ publicRef: string; slug: string }>('/v1/pro/orgs', {
      name: form.name, kind: form.kind,
      website: form.website || undefined, description: form.description || undefined,
    });
    setCreating(false);
    if (res.ok) { setForm({ name: '', kind: 'NEWSROOM', website: '', description: '' }); void load(); }
    else setError(res.error ?? 'Create failed');
  }

  return (
    <div className="pro-page">
      <h1>Our Intel Pro</h1>
      <p className="pro-dim">
        Institutional accounts for newsrooms, NGOs, researchers, logistics and
        humanitarian teams — aggregated, anonymized intelligence on top of the
        public network.
      </p>

      <h2>Your organizations</h2>
      {loading ? <p className="pro-dim">Loading…</p>
        : error ? <p className="pro-dim">{error}</p>
        : !orgs.length ? <p className="pro-dim">No organizations yet — create one below.</p>
        : (
          <div className="pro-grid">
            {orgs.map(({ org, role }) => (
              <Link key={org.publicRef} href={`/pro/${org.publicRef}`} className="pro-card">
                <div className="pro-card-top">
                  <strong>{org.name}</strong>
                  {org.verificationStatus === 'VERIFIED' && <span className="pro-verified"><ICheck size={11} strokeWidth={2.4} style={inlineIcon} /> verified</span>}
                  {org.verificationStatus === 'PENDING' && <span className="pro-pending">pending review</span>}
                </div>
                <p className="pro-card-meta">
                  {KIND_LABEL[org.kind] ?? org.kind} · {org.country?.name ?? 'global'} · {org._count.members} member{org._count.members === 1 ? '' : 's'}
                </p>
                <p className="pro-card-meta">{org.publicRef} · your role: {role}</p>
              </Link>
            ))}
          </div>
        )}

      <h2>Create organization</h2>
      <form className="pro-form" onSubmit={create}>
        <label>Name<input required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>Type
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <label>Website<input type="url" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} /></label>
        <label>Description<textarea rows={3} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        <button className="primary" type="submit" disabled={creating || !form.name.trim()}>
          {creating ? 'Creating…' : 'Create organization'}
        </button>
        <p className="pro-dim">New organizations start pending — platform staff review for verification.</p>
      </form>
    </div>
  );
}
