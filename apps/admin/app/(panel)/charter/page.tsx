'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { PLATFORM, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Select, Table, Td } from '../../../components/ui';

interface Article { ref: string; title: string; sections: { ref: string; text: string }[] }

interface Version {
  id: string; version: number; title: string; status: string;
  articles: Article[]; body: string; changeNote: string | null;
  effectiveAt: string | null; publishedAt: string | null;
  authorizedBy?: { handle: string } | null;
}

interface Amendment {
  id: string; title: string; summary: string; status: string;
  createdAt: string; decidedAt: string | null; decisionNote: string | null;
  proposer?: { handle: string } | null;
  baseVersion?: { version: number } | null;
}

interface Policy {
  id: string; key: string; title: string; description: string;
  articleRef: string; status: string;
  charterVersion?: { version: number } | null;
}

const TONE: Record<string, 'ok' | 'warn' | 'danger' | 'info'> = {
  PUBLISHED: 'ok', DRAFT: 'info', SUPERSEDED: 'warn',
  PROPOSED: 'warn', APPROVED: 'ok', REJECTED: 'danger', WITHDRAWN: 'warn',
  ACTIVE: 'ok', RETIRED: 'warn',
};

const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString() : '—');
const textarea: React.CSSProperties = {
  width: '100%', minHeight: 110, fontFamily: 'inherit', fontSize: 13,
  padding: '8px 10px', borderRadius: 'var(--oi-radius-md)',
  border: '1px solid var(--oi-border-default)', background: 'var(--oi-bg-input)', color: 'inherit',
};

/** Constitutional management — draft/publish versions, decide amendments, maintain the machine-enforceable policy registry. PLATFORM-gated per the separation-of-powers article. */
export default function CharterPage() {
  const { can } = useAuth();
  const allowed = can(PLATFORM);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [amendments, setAmendments] = useState<Amendment[] | null>(null);
  const [policies, setPolicies] = useState<Policy[] | null>(null);
  const [amStatus, setAmStatus] = useState('PROPOSED');
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [draftOpen, setDraftOpen] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: '', body: '', articles: '', changeNote: '', effectiveAt: '' });
  const [pubTarget, setPubTarget] = useState<Version | null>(null);
  const [pubEff, setPubEff] = useState('');
  const [decide, setDecide] = useState<Amendment | null>(null);
  const [decideForm, setDecideForm] = useState({ approved: true, note: '', effectiveAt: '' });
  const [polForm, setPolForm] = useState({ key: '', title: '', description: '', articleRef: '' });

  const fail = (e?: string) => setErr(e ?? 'Request failed');

  const load = useCallback(() => {
    api.get<Version[]>('/v1/governance/admin/charter/versions').then((r) => {
      if (r.ok && Array.isArray(r.data)) setVersions(r.data); else fail(r.error);
    });
    api.get<Policy[]>('/v1/governance/admin/policies').then((r) => {
      if (r.ok && Array.isArray(r.data)) setPolicies(r.data); else fail(r.error);
    });
  }, []);
  const loadAmendments = useCallback(() => {
    api.get<Amendment[]>(`/v1/governance/admin/charter/amendments${amStatus ? `?status=${amStatus}` : ''}`).then((r) => {
      if (r.ok && Array.isArray(r.data)) setAmendments(r.data); else fail(r.error);
    });
  }, [amStatus]);
  useEffect(load, [load]);
  useEffect(loadAmendments, [loadAmendments]);

  const openDraft = async (v?: Version) => {
    setErr(null);
    if (!v) {
      setDraftId(null);
      setDraft({ title: '', body: '', articles: '[\n  {\n    "ref": "I",\n    "title": "",\n    "sections": [{ "ref": "1.1", "text": "" }]\n  }\n]', changeNote: '', effectiveAt: '' });
      setDraftOpen(true);
      return;
    }
    const r = await api.get<Version>(`/v1/governance/admin/charter/versions/${v.id}`);
    if (!r.ok || !r.data) return fail(r.error);
    const full = r.data;
    setDraftId(full.id);
    setDraft({
      title: full.title, body: full.body,
      articles: JSON.stringify(full.articles, null, 2),
      changeNote: full.changeNote ?? '', effectiveAt: full.effectiveAt?.slice(0, 10) ?? '',
    });
    setDraftOpen(true);
  };

  const saveDraft = async () => {
    setErr(null);
    let articles: unknown;
    try { articles = JSON.parse(draft.articles); } catch { return setErr('Articles must be valid JSON'); }
    const body = { title: draft.title, body: draft.body, articles, changeNote: draft.changeNote || undefined, effectiveAt: draft.effectiveAt || undefined };
    const r = draftId
      ? await api.patch(`/v1/governance/admin/charter/versions/${draftId}`, body)
      : await api.post('/v1/governance/admin/charter/versions', body);
    if (!r.ok) return fail(r.error);
    setDraftOpen(false); setMsg(draftId ? 'Draft updated' : 'Draft created'); load();
  };

  const publish = async () => {
    if (!pubTarget) return;
    const r = await api.post(`/v1/governance/admin/charter/versions/${pubTarget.id}/publish`, { effectiveAt: pubEff || undefined });
    if (!r.ok) return fail(r.error);
    setPubTarget(null); setPubEff(''); setMsg(`v${pubTarget.version} published`); load();
  };

  const decideAmendment = async () => {
    if (!decide) return;
    const r = await api.post(`/v1/governance/admin/charter/amendments/${decide.id}/decide`, {
      approved: decideForm.approved, note: decideForm.note || undefined, effectiveAt: decideForm.effectiveAt || undefined,
    });
    if (!r.ok) return fail(r.error);
    setDecide(null); setMsg(`Amendment ${decideForm.approved ? 'approved' : 'rejected'}`); loadAmendments(); load();
  };

  const registerPolicy = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    const r = await api.post('/v1/governance/admin/policies', {
      key: polForm.key, title: polForm.title, description: polForm.description, articleRef: polForm.articleRef,
    });
    if (!r.ok) return fail(r.error);
    setPolForm({ key: '', title: '', description: '', articleRef: '' }); setMsg(`Policy ${polForm.key} registered`); load();
  };

  const retire = async (id: string) => {
    const r = await api.post(`/v1/governance/admin/policies/${id}/retire`, {});
    if (!r.ok) return fail(r.error);
    setMsg('Policy retired'); load();
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Civic Charter</h1>
      {!allowed ? <p className="oi-caption oi-text-tertiary">Read-only — constitutional management requires PLATFORM_ADMIN.</p> : null}
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      {msg ? <p style={{ color: 'var(--oi-success)', fontSize: 13 }}>{msg}</p> : null}

      <Card
        title="Versions"
        right={allowed ? <Btn sm kind="primary" onClick={() => void openDraft()}>New draft</Btn> : undefined}
      >
        {!versions ? <span className="oi-spin" /> : versions.length === 0 ? <Empty>No charter versions.</Empty> : (
          <Table head={['Ver', 'Title', 'Status', 'Published', 'Effective', 'Change note', 'By', 'Actions']}>
            {versions.map((v) => (
              <tr key={v.id}>
                <Td mono>v{v.version}</Td>
                <Td>{v.title}</Td>
                <Td><Badge tone={TONE[v.status]}>{v.status}</Badge></Td>
                <Td mono>{fmt(v.publishedAt)}</Td>
                <Td mono>{fmt(v.effectiveAt)}</Td>
                <Td style={{ maxWidth: 220 }}>{v.changeNote ?? '—'}</Td>
                <Td>{v.authorizedBy?.handle ?? '—'}</Td>
                <Td>
                  {allowed && v.status === 'DRAFT' ? (
                    <span style={{ display: 'flex', gap: 6 }}>
                      <Btn sm onClick={() => void openDraft(v)}>Edit</Btn>
                      <Btn sm kind="primary" onClick={() => { setPubTarget(v); setPubEff(v.effectiveAt?.slice(0, 10) ?? ''); }}>Publish</Btn>
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Amendment proposals">
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          {['PROPOSED', 'APPROVED', 'REJECTED', 'WITHDRAWN', ''].map((s) => (
            <Btn key={s || 'all'} sm kind={amStatus === s ? 'primary' : 'ghost'} onClick={() => setAmStatus(s)}>{s || 'All'}</Btn>
          ))}
        </div>
        {!amendments ? <span className="oi-spin" /> : amendments.length === 0 ? <Empty>No proposals in this state.</Empty> : (
          <Table head={['Title', 'Summary', 'Base', 'Proposer', 'Status', 'Filed', 'Actions']}>
            {amendments.map((a) => (
              <tr key={a.id}>
                <Td>{a.title}</Td>
                <Td style={{ maxWidth: 320 }}>{a.summary}</Td>
                <Td mono>{a.baseVersion ? `v${a.baseVersion.version}` : '—'}</Td>
                <Td>@{a.proposer?.handle ?? '—'}</Td>
                <Td><Badge tone={TONE[a.status]}>{a.status}</Badge></Td>
                <Td mono>{fmt(a.createdAt)}</Td>
                <Td>{allowed && a.status === 'PROPOSED' ? <Btn sm onClick={() => { setDecide(a); setDecideForm({ approved: true, note: '', effectiveAt: '' }); }}>Decide</Btn> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Policy registry — machine-enforceable provisions">
        {!policies ? <span className="oi-spin" /> : policies.length === 0 ? <Empty>No policies registered.</Empty> : (
          <Table head={['Key', 'Title', 'Provision', 'Article', 'Charter', 'Status', 'Actions']}>
            {policies.map((p) => (
              <tr key={p.id}>
                <Td mono>{p.key}</Td>
                <Td>{p.title}</Td>
                <Td style={{ maxWidth: 300 }}>{p.description}</Td>
                <Td mono>{p.articleRef}</Td>
                <Td mono>{p.charterVersion ? `v${p.charterVersion.version}` : '—'}</Td>
                <Td><Badge tone={TONE[p.status]}>{p.status}</Badge></Td>
                <Td>{allowed && p.status === 'ACTIVE' ? <Btn sm kind="ghost" onClick={() => void retire(p.id)}>Retire</Btn> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
        {allowed ? (
          <form style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }} onSubmit={(e) => void registerPolicy(e)}>
            <Input placeholder="policy.key" required value={polForm.key} onChange={(e) => setPolForm({ ...polForm, key: e.target.value })} style={{ width: 200 }} />
            <Input placeholder="Title" required value={polForm.title} onChange={(e) => setPolForm({ ...polForm, title: e.target.value })} style={{ flex: 1, minWidth: 160 }} />
            <Input placeholder="Provision description" required value={polForm.description} onChange={(e) => setPolForm({ ...polForm, description: e.target.value })} style={{ flex: 1, minWidth: 160 }} />
            <Input placeholder="Article ref (e.g. VI.2)" required value={polForm.articleRef} onChange={(e) => setPolForm({ ...polForm, articleRef: e.target.value })} style={{ width: 140 }} />
            <Btn kind="primary" type="submit">Register</Btn>
          </form>
        ) : null}
      </Card>

      {/* ---- draft create/edit ---- */}
      <Modal open={draftOpen} onClose={() => setDraftOpen(false)} title={draftId ? 'Edit draft' : 'New charter draft'}>
        <div style={{ display: 'grid', gap: 10 }}>
          <Input placeholder="Title" required value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea placeholder="Preamble / body" style={textarea} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
          <textarea placeholder="Articles — JSON array of {ref,title,sections[]}" style={{ ...textarea, minHeight: 160, fontFamily: 'monospace', fontSize: 12 }} value={draft.articles} onChange={(e) => setDraft({ ...draft, articles: e.target.value })} />
          <Input placeholder="Change note" value={draft.changeNote} onChange={(e) => setDraft({ ...draft, changeNote: e.target.value })} />
          <Input type="date" value={draft.effectiveAt} onChange={(e) => setDraft({ ...draft, effectiveAt: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setDraftOpen(false)}>Cancel</Btn>
            <Btn kind="primary" onClick={() => void saveDraft()}>Save draft</Btn>
          </div>
        </div>
      </Modal>

      {/* ---- publish ---- */}
      <Modal open={!!pubTarget} onClose={() => setPubTarget(null)} title={`Publish v${pubTarget?.version}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>
          Publishing supersedes the current charter. Published versions are immutable — the change cannot be undone.
        </p>
        <label className="oi-caption oi-text-tertiary">Effective date (blank = immediate)</label>
        <Input type="date" value={pubEff} onChange={(e) => setPubEff(e.target.value)} />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <Btn onClick={() => setPubTarget(null)}>Cancel</Btn>
          <Btn kind="primary" onClick={() => void publish()}>Publish</Btn>
        </div>
      </Modal>

      {/* ---- amendment decide ---- */}
      <Modal open={!!decide} onClose={() => setDecide(null)} title={`Decide: ${decide?.title}`}>
        <p style={{ fontSize: 13, color: 'var(--oi-text-secondary)' }}>{decide?.summary}</p>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <Select value={String(decideForm.approved)} onChange={(e) => setDecideForm({ ...decideForm, approved: e.target.value === 'true' })}>
            <option value="true">Approve — ratify as a new charter version</option>
            <option value="false">Reject</option>
          </Select>
          <Input placeholder="Decision note" value={decideForm.note} onChange={(e) => setDecideForm({ ...decideForm, note: e.target.value })} />
          {decideForm.approved ? (
            <Input type="date" value={decideForm.effectiveAt} onChange={(e) => setDecideForm({ ...decideForm, effectiveAt: e.target.value })} />
          ) : null}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn onClick={() => setDecide(null)}>Cancel</Btn>
            <Btn kind="primary" onClick={() => void decideAmendment()}>Confirm</Btn>
          </div>
        </div>
      </Modal>
    </div>
  );
}
