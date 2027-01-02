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
const STATUS_LABEL: Record<string, string> = {
  PUBLISHED: 'In force',
  SUPERSEDED: 'Superseded',
  DRAFT: 'Draft',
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
  const [activeArticle, setActiveArticle] = useState<string | null>(null);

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

  // Scroll-spy — highlight the article currently in view in the TOC rail.
  useEffect(() => {
    if (!articleIndex.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActiveArticle(e.target.id.replace('article-', ''));
        }
      },
      { rootMargin: '-80px 0px -70% 0px' },
    );
    articleIndex.forEach((a) => {
      const el = document.getElementById(`article-${a.ref}`);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [articleIndex]);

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
      <style>{`
        .oi-charter-hero {
          position: relative; overflow: hidden;
          border: 1px solid var(--oi-glass-border);
          border-radius: var(--oi-radius-lg, 16px);
          background: var(--oi-glass-bg-primary, var(--oi-bg-elevated));
          padding: var(--oi-space-6) var(--oi-space-5);
          display: flex; gap: var(--oi-space-4); align-items: center;
        }
        .oi-charter-hero::before {
          content: ''; position: absolute; inset: 0 auto 0 0; width: 3px;
          background: linear-gradient(180deg, var(--oi-accent-primary), transparent);
        }
        .oi-charter-hero__seal {
          flex: none; width: 58px; height: 58px; border-radius: 50%;
          display: grid; place-items: center;
          font-weight: 700; font-size: 17px; letter-spacing: 0.02em;
          color: var(--oi-accent-primary);
          background: var(--oi-bg-accent-subtle);
          border: 1px solid var(--oi-accent-primary);
          box-shadow: 0 0 0 5px var(--oi-bg-accent-subtle);
          font-variant-numeric: tabular-nums;
        }
        .oi-charter-layout {
          display: grid; grid-template-columns: 232px minmax(0, 1fr);
          gap: var(--oi-space-5); align-items: start;
        }
        .oi-charter-toc {
          position: sticky; top: calc(var(--oi-topbar-offset, 0px) + 72px);
          border: 1px solid var(--oi-glass-border);
          border-radius: var(--oi-radius-md);
          background: var(--oi-glass-bg-primary, var(--oi-bg-elevated));
          padding: var(--oi-space-3);
          max-height: calc(100vh - 140px); overflow-y: auto;
          scrollbar-width: thin;
        }
        .oi-charter-toc a {
          display: flex; gap: 10px; align-items: baseline;
          padding: 8px 10px; border-radius: var(--oi-radius-sm, 8px);
          font-size: 13.5px; line-height: 1.35;
          color: var(--oi-text-secondary); text-decoration: none;
          border-left: 2px solid transparent;
        }
        .oi-charter-toc a:hover { background: var(--oi-bg-elevated); color: var(--oi-text-primary); }
        .oi-charter-toc a.current {
          color: var(--oi-accent-primary); font-weight: 600;
          border-left-color: var(--oi-accent-primary);
          background: var(--oi-bg-accent-subtle);
        }
        .oi-charter-toc a .ref { font-variant-numeric: tabular-nums; color: var(--oi-text-tertiary); flex: none; }
        .oi-charter-toc a.current .ref { color: var(--oi-accent-primary); }
        .oi-charter-article {
          border: 1px solid var(--oi-glass-border);
          border-radius: var(--oi-radius-md);
          background: var(--oi-glass-bg-primary, var(--oi-bg-elevated));
          padding: var(--oi-space-5);
          scroll-margin-top: calc(var(--oi-topbar-offset, 0px) + 80px);
        }
        .oi-charter-article__marker {
          flex: none; min-width: 34px; height: 34px; padding: 0 8px;
          display: inline-grid; place-items: center;
          border-radius: var(--oi-radius-sm, 8px);
          font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums;
          color: var(--oi-accent-primary); background: var(--oi-bg-accent-subtle);
        }
        .oi-charter-article__section { display: flex; gap: 14px; }
        .oi-charter-article__section .ref {
          flex: none; width: 34px; padding-top: 2px; text-align: right;
          font-size: 12px; font-variant-numeric: tabular-nums;
          color: var(--oi-text-tertiary);
        }
        .oi-charter-timeline { position: relative; margin: 0; padding: 0 0 0 18px; list-style: none; }
        .oi-charter-timeline::before {
          content: ''; position: absolute; left: 4px; top: 10px; bottom: 10px;
          width: 1px; background: var(--oi-border-subtle);
        }
        .oi-charter-timeline li { position: relative; padding: 10px 0 10px 14px; }
        .oi-charter-timeline li::before {
          content: ''; position: absolute; left: -17px; top: 17px;
          width: 9px; height: 9px; border-radius: 50%;
          background: var(--oi-node, var(--oi-text-tertiary));
          box-shadow: 0 0 0 3px var(--oi-glass-solid-primary, var(--oi-bg-elevated));
        }
        @media (max-width: 900px) {
          .oi-charter-layout { grid-template-columns: minmax(0, 1fr); }
          .oi-charter-toc {
            position: static; max-height: none;
            display: flex; gap: 4px; overflow-x: auto; padding: var(--oi-space-2);
          }
          .oi-charter-toc a { flex: none; border-left: none; border-bottom: 2px solid transparent; }
          .oi-charter-toc a.current { border-bottom-color: var(--oi-accent-primary); }
          .oi-charter-toc .oi-caption { display: none; }
          .oi-charter-hero { flex-direction: column; align-items: flex-start; }
        }
      `}</style>

      {loading && <p className="oi-meta">Loading the charter…</p>}
      {err && !loading && (
        <EmptyState
          title="Charter not yet published"
          body="The civic charter has not been ratified on this deployment."
        />
      )}
      {doc && (
        <div className="oi-charter" style={{ display: 'grid', gap: 'var(--oi-space-5)' }}>
          {/* ---- document header ---- */}
          <div className="oi-charter-hero">
            <span className="oi-charter-hero__seal" aria-hidden="true">v{doc.version}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', letterSpacing: '0.08em' }}>
                {doc.title.toUpperCase()}
              </div>
              <div className="oi-meta" style={{ marginTop: 5 }}>
                Ratified by <strong>@{doc.authorizedBy?.handle ?? 'platform'}</strong>
                {doc.publishedAt ? ` · published ${fmtDate(doc.publishedAt)}` : ''}
                {doc.effectiveAt ? ` · effective ${fmtDate(doc.effectiveAt)}` : ''}
              </div>
              {doc.changeNote ? (
                <p className="oi-body" style={{ margin: '8px 0 0', color: 'var(--oi-text-secondary)' }}>
                  {doc.changeNote}
                </p>
              ) : null}
            </div>
            <span
              className="oi-badge"
              style={{ color: STATUS_TONE[doc.status], borderColor: 'currentColor', flex: 'none' }}
            >
              {STATUS_LABEL[doc.status] ?? doc.status}
            </span>
          </div>

          {/* ---- reader: sticky TOC + articles ---- */}
          <div className="oi-charter-layout">
            <nav className="oi-charter-toc" aria-label="Articles">
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', padding: '4px 10px 8px' }}>
                CONTENTS
              </div>
              {articleIndex.map((a) => (
                <a
                  key={a.ref}
                  href={`#article-${a.ref}`}
                  className={activeArticle === a.ref ? 'current' : ''}
                >
                  <span className="ref">{a.ref}</span>
                  <span>{a.title}</span>
                </a>
              ))}
            </nav>

            <div style={{ display: 'grid', gap: 'var(--oi-space-4)', minWidth: 0 }}>
              {articleIndex.map((a) => (
                <article key={a.ref} id={`article-${a.ref}`} className="oi-charter-article">
                  <h2 className="oi-title" style={{ fontSize: 18, margin: 0, display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span className="oi-charter-article__marker">{a.ref}</span>
                    {a.title}
                  </h2>
                  <div style={{ display: 'grid', gap: 'var(--oi-space-3)', marginTop: 'var(--oi-space-4)' }}>
                    {a.sections.map((s) => (
                      <p key={s.ref} className="oi-body oi-charter-article__section" style={{ margin: 0, lineHeight: 1.7 }}>
                        <span className="ref">{s.ref}</span>
                        <span>{s.text}</span>
                      </p>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>

          {/* ---- change history ---- */}
          {versions.length > 0 && (
            <section className="oi-charter-article">
              <div className="oi-caption" style={{ color: 'var(--oi-text-tertiary)', marginBottom: 4 }}>
                CHANGE HISTORY
              </div>
              <ol className="oi-charter-timeline">
                {versions.map((v) => (
                  <li key={v.id} style={{ ['--oi-node' as never]: STATUS_TONE[v.status] }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="oi-charter__link"
                        style={{ fontWeight: 600, minWidth: 44, textAlign: 'left' }}
                        onClick={() => open(v.version)}
                      >
                        v{v.version}
                      </button>
                      <span className="oi-meta" style={{ color: STATUS_TONE[v.status] }}>
                        {STATUS_LABEL[v.status] ?? v.status}
                      </span>
                      <span className="oi-meta">{fmtDate(v.publishedAt)}</span>
                    </div>
                    {v.changeNote ? (
                      <p className="oi-meta" style={{ margin: '3px 0 0', color: 'var(--oi-text-secondary)' }}>
                        {v.changeNote}
                      </p>
                    ) : null}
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
