'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, EmptyState, Input, Modal, Select, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';

interface CharterArticle {
  ref: string;
  title: string;
  sections: { ref: string; text: string }[];
}

interface CharterVersion {
  id: string;
  version: number;
  title: string;
  body: string;
  articles: CharterArticle[];
  status: 'DRAFT' | 'PUBLISHED' | 'SUPERSEDED';
  effectiveAt: string | null;
  publishedAt: string | null;
  changeNote: string | null;
  authorizedBy?: { handle: string } | null;
}

interface VersionRow {
  id: string; version: number; title: string; status: string;
  effectiveAt: string | null; publishedAt: string | null; changeNote: string | null;
}

const STATUS_TONE: Record<string, string> = {
  PUBLISHED: 'var(--oi-success, #2da56f)',
  SUPERSEDED: 'var(--oi-text-tertiary)',
  DRAFT: 'var(--oi-warn, #d9a441)',
};

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';

/**
 * The Civic Charter — the platform's constitutional document. Versioned
 * and immutable once published; every member can inspect current and
 * previous versions, navigate by article, and see what changed.
 */
export default function CharterPage() {
  const toast = useToast();
  const [doc, setDoc] = useState<CharterVersion | null>(null);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [proposal, setProposal] = useState({ title: '', summary: '', body: '' });
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => setSignedIn(!!getToken()), []);

  useEffect(() => {
    void api.get<CharterVersion>('/v1/governance/charter').then((r) => {
      if (r.ok && r.data) setDoc(r.data);
      else setErr(r.error ?? 'Charter unavailable');
      setLoading(false);
    });
    void api.get<VersionRow[]>('/v1/governance/charter/versions').then((r) => {
      if (r.ok && Array.isArray(r.data)) setVersions(r.data);
    });
  }, []);

  const open = (v: number) => {
    if (doc?.version === v) return;
    void api.get<CharterVersion>(`/v1/governance/charter/versions/${v}`).then((r) => {
      if (r.ok && r.data) setDoc(r.data);
    });
  };

  const articleIndex = useMemo(() => doc?.articles ?? [], [doc]);

  return (
    <ScreenStub
      title="Civic Charter"
      purpose="The constitutional framework for community representation and moderation."
      actions={
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {signedIn ? (
            <Button size="sm" variant="secondary" onClick={() => setProposeOpen(true)}>
              Propose amendment
            </Button>
          ) : null}
          {versions.length > 1 ? (
          <Select
            aria-label="Charter version"
            value={String(doc?.version ?? '')}
            onChange={(e) => open(Number(e.target.value))}
            options={versions.map((v) => ({
              value: String(v.version),
              label: `v${v.version}${v.status === 'PUBLISHED' ? ' — in force' : ''}`,
            }))}
          />
          ) : null}
        </div>
      }
    >
      {loading && <p className="oi-meta">Loading the charter…</p>}
      {err && !loading && (
        <EmptyState
          title="Charter not yet published"
          body="The civic charter has not been ratified on this deployment."
        />
      )}
      {doc && (
        <div className="oi-charter" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 'var(--oi-space-6)' }}>
          {/* ---- version banner ---- */}
          <div
            className="oi-card"
            style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--oi-space-4)', alignItems: 'center' }}
          >
            <div style={{ flex: 1, minWidth: 200 }}>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', letterSpacing: '0.08em' }}>
                {doc.title.toUpperCase()} — VERSION {doc.version}
              </div>
              <div className="oi-meta" style={{ marginTop: 4 }}>
                Ratified by <strong>@{doc.authorizedBy?.handle ?? 'platform'}</strong>
                {doc.publishedAt ? ` · published ${fmtDate(doc.publishedAt)}` : ''}
                {doc.effectiveAt ? ` · effective ${fmtDate(doc.effectiveAt)}` : ''}
              </div>
              {doc.changeNote ? (
                <p className="oi-meta" style={{ marginTop: 6, color: 'var(--oi-text-secondary)' }}>
                  {doc.changeNote}
                </p>
              ) : null}
            </div>
            <span
              className="oi-badge"
              style={{ color: STATUS_TONE[doc.status], borderColor: 'currentColor' }}
            >
              {doc.status}
            </span>
          </div>

          {/* ---- article nav ---- */}
          <nav className="oi-card" aria-label="Articles">
            <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
              ARTICLES
            </div>
            <ol style={{ margin: 0, padding: 0, listStyle: 'none', columns: 2, columnGap: 32 }}>
              {articleIndex.map((a) => (
                <li key={a.ref} style={{ marginBottom: 6, breakInside: 'avoid' }}>
                  <a href={`#article-${a.ref}`} style={{ fontSize: 14 }}>
                    <span className="oi-meta" style={{ marginRight: 8, fontVariantNumeric: 'tabular-nums' }}>
                      {a.ref}
                    </span>
                    {a.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          {/* ---- articles ---- */}
          {articleIndex.map((a) => (
            <article key={a.ref} id={`article-${a.ref}`} className="oi-card" style={{ scrollMarginTop: 90 }}>
              <h2 className="oi-title" style={{ fontSize: 18, margin: 0 }}>
                <span style={{ color: 'var(--oi-accent)', marginRight: 10 }}>Article {a.ref}</span>
                {a.title}
              </h2>
              <div style={{ display: 'grid', gap: 'var(--oi-space-3)', marginTop: 'var(--oi-space-4)' }}>
                {a.sections.map((s) => (
                  <p key={s.ref} className="oi-body" style={{ margin: 0, lineHeight: 1.65 }}>
                    <span className="oi-meta" style={{ marginRight: 10, fontVariantNumeric: 'tabular-nums' }}>
                      {s.ref}
                    </span>
                    {s.text}
                  </p>
                ))}
              </div>
            </article>
          ))}

          {/* ---- change history ---- */}
          {versions.length > 0 && (
            <section className="oi-card">
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 8 }}>
                CHANGE HISTORY
              </div>
              <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                {versions.map((v) => (
                  <li
                    key={v.id}
                    style={{
                      display: 'flex', alignItems: 'baseline', gap: 12,
                      padding: '8px 0', borderTop: '1px solid var(--oi-border-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      className="oi-charter__link"
                      style={{ fontWeight: 600, minWidth: 44, textAlign: 'left' }}
                      onClick={() => open(v.version)}
                    >
                      v{v.version}
                    </button>
                    <span className="oi-meta" style={{ color: STATUS_TONE[v.status] }}>{v.status}</span>
                    <span className="oi-meta">{fmtDate(v.publishedAt)}</span>
                    <span className="oi-meta" style={{ flex: 1, color: 'var(--oi-text-secondary)' }}>
                      {v.changeNote ?? '—'}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}

      {/* ---- propose an amendment ---- */}
      <Modal
        open={proposeOpen}
        onClose={() => setProposeOpen(false)}
        title="Propose a charter amendment"
        footer={
          <>
            <Button variant="ghost" onClick={() => setProposeOpen(false)}>Cancel</Button>
            <Button
              disabled={!proposal.title.trim() || !proposal.summary.trim()}
              onClick={async () => {
                const r = await api.post('/v1/governance/charter/amendments', {
                  title: proposal.title.trim(),
                  summary: proposal.summary.trim(),
                  proposedBody: proposal.body.trim() || undefined,
                });
                if (r.ok) {
                  toast.toast('Amendment submitted — platform administration will review it.');
                  setProposeOpen(false);
                  setProposal({ title: '', summary: '', body: '' });
                } else toast.toast(r.error ?? 'Submission failed', 'error');
              }}
            >
              Submit proposal
            </Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <Input
            placeholder="Amendment title"
            value={proposal.title}
            onChange={(e) => setProposal({ ...proposal, title: e.target.value })}
          />
          <textarea
            className="oi-input"
            placeholder="Summary — what changes and why"
            style={{ minHeight: 90, resize: 'vertical' }}
            value={proposal.summary}
            onChange={(e) => setProposal({ ...proposal, summary: e.target.value })}
          />
          <textarea
            className="oi-input"
            placeholder="Proposed article text (optional)"
            style={{ minHeight: 120, resize: 'vertical' }}
            value={proposal.body}
            onChange={(e) => setProposal({ ...proposal, body: e.target.value })}
          />
        </div>
      </Modal>
    </ScreenStub>
  );
}
