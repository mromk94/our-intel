'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { MODERATION, TRUST_SAFETY, useAuth } from '../../../lib/auth';
import { Badge, Btn, Card, Empty, Input, JustifyField, Modal, Select, Table, Td } from '../../../components/ui';

interface R {
  id: string; publicRef: string; title?: string | null; lifecycle: string;
  visibility: string; verificationStatus: string; incidentStatus: string;
  sensitiveTags: string[]; anonymousDisplay: boolean; publishedAt?: string | null;
  author?: { handle: string } | null;
  category?: { key: string; label: string } | null;
  country?: { iso2: string; name: string } | null;
}

const SENSITIVE = ['ELECTIONS', 'CRIME_VICTIM', 'PII', 'RESTRICTED_EVIDENCE'];

export default function IntelPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<R[]>([]);
  const [f, setF] = useState({ status: '', verification: '', sensitive: '', q: '' });
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<R | null>(null);
  const [justification, setJustification] = useState('');
  const [revealed, setRevealed] = useState<string | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    api.get<{ items: R[] }>(`/v1/admin/intel?${p}`).then((r) => {
      if (r.ok && r.data) setItems(r.data.items); else setErr(r.error ?? 'Failed');
    });
  }, [f]);
  useEffect(load, [load]);

  const reveal = async (resource: 'ANONYMOUS_AUTHOR' | 'EXACT_COORDINATES') => {
    if (!sel) return;
    const r = await api.get(`/v1/admin/intel/${sel.id}/reveal/${resource}?justification=${encodeURIComponent(justification)}`);
    setRevealed(r.ok ? JSON.stringify(r.data, null, 2) : r.error ?? 'Denied');
  };

  const patch = async (body: Record<string, unknown>, path: string) => {
    if (!sel) return;
    const r = await api.patch(`/v1/admin/intel/${sel.id}/${path}`, body);
    if (!r.ok) setErr(r.error ?? 'Failed'); else { load(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <h1 style={{ fontSize: 20, margin: 0 }}>Intel reports</h1>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Input placeholder="Search ref / title" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} style={{ width: 200 }} />
        <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="">Any lifecycle</option>
          {['DRAFT', 'PUBLISHED', 'UPDATED', 'CORRECTED', 'RETRACTED', 'REMOVED'].map((s) => <option key={s}>{s}</option>)}
        </Select>
        <Select value={f.verification} onChange={(e) => setF({ ...f, verification: e.target.value })}>
          <option value="">Any verification</option>
          {['UNVERIFIED', 'CORROBORATED', 'VERIFIED', 'DISPUTED', 'FALSE_OR_RETRACTED'].map((s) => <option key={s}>{s}</option>)}
        </Select>
        <Select value={f.sensitive} onChange={(e) => setF({ ...f, sensitive: e.target.value })}>
          <option value="">Any sensitivity</option>
          {SENSITIVE.map((s) => <option key={s}>{s}</option>)}
        </Select>
      </div>
      {err ? <p style={{ color: 'var(--oi-danger)', fontSize: 13 }}>{err}</p> : null}
      <Card>
        {items.length === 0 ? <Empty>No reports match.</Empty> : (
          <Table head={['Ref', 'Title', 'Lifecycle', 'Verification', 'Visibility', 'Sensitive', 'Actions']}>
            {items.map((r) => (
              <tr key={r.id}>
                <Td mono>{r.publicRef}</Td>
                <Td>{r.title ?? '—'}<div className="oi-caption oi-text-tertiary">@{r.author?.handle} · {r.country?.iso2 ?? '—'}</div></Td>
                <Td><Badge tone={r.lifecycle === 'REMOVED' ? 'danger' : r.lifecycle === 'PUBLISHED' ? 'ok' : 'info'}>{r.lifecycle}</Badge></Td>
                <Td><span className={`oi-badge oi-badge--${r.verificationStatus === 'FALSE_OR_RETRACTED' ? 'false' : r.verificationStatus.toLowerCase()}`}>{r.verificationStatus}</span></Td>
                <Td><Badge tone={r.visibility === 'RESTRICTED' ? 'warn' : undefined}>{r.visibility}</Badge></Td>
                <Td>{r.sensitiveTags.length ? <Badge tone="danger">{r.sensitiveTags.join(' ')}</Badge> : '—'}</Td>
                <Td><Btn sm onClick={() => { setSel(r); setRevealed(null); setJustification(''); }}>Manage</Btn></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={!!sel} onClose={() => setSel(null)} title={sel?.publicRef ?? ''}>
        {sel ? (
          <div style={{ display: 'grid', gap: 12 }}>
            {can(MODERATION) ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <label className="oi-caption oi-text-tertiary">Visibility</label>
                <Select value={sel.visibility} onChange={(e) => patch({ visibility: e.target.value }, 'visibility')}>
                  {['PUBLIC', 'FOLLOWERS_ONLY', 'RESTRICTED'].map((v) => <option key={v}>{v}</option>)}
                </Select>
              </div>
            ) : null}
            {can(TRUST_SAFETY) ? (
              <>
                <div>
                  <label className="oi-caption oi-text-tertiary">Sensitivity tags</label>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    {SENSITIVE.map((t) => {
                      const on = sel.sensitiveTags.includes(t);
                      return (
                        <Btn key={t} sm kind={on ? 'danger' : 'ghost'} onClick={() =>
                          patch({ tags: on ? sel.sensitiveTags.filter((x) => x !== t) : [...sel.sensitiveTags, t] }, 'sensitivity')}>{t}</Btn>
                      );
                    })}
                  </div>
                </div>
                <div style={{ borderTop: '1px solid var(--oi-border-subtle)', paddingTop: 10, display: 'grid', gap: 8 }}>
                  <label className="oi-caption oi-text-tertiary">Privileged reveal — audited, requires justification</label>
                  <JustifyField value={justification} onChange={setJustification} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Btn sm onClick={() => reveal('ANONYMOUS_AUTHOR')} disabled={justification.trim().length < 10}>Reveal author</Btn>
                    <Btn sm onClick={() => reveal('EXACT_COORDINATES')} disabled={justification.trim().length < 10}>Reveal coordinates</Btn>
                  </div>
                  {revealed ? <pre style={{ fontSize: 12, background: 'var(--oi-bg-secondary)', padding: 10, borderRadius: 8, whiteSpace: 'pre-wrap' }}>{revealed}</pre> : null}
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
