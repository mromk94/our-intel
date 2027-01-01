'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { DemoGrid } from '../../../components/demos';
import { ARTICLES, FEATURES, fetchExplored, getExplored } from '../../../lib/learn';
import { IBulb, ICheck, ISearch, inlineIcon } from '../../../components/icons';

const SECTIONS = ['Basics', 'Reporting', 'Trust', 'Places & alerts', 'Privacy'] as const;

/** Help centre — searchable plain-language articles + guided examples. */
export default function HelpPage() {
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [explored, setExplored] = useState<Set<string>>(new Set());

  useEffect(() => {
    setExplored(getExplored());
    void fetchExplored().then(setExplored);
  }, []);

  const query = q.trim().toLowerCase();
  const hits = useMemo(() => {
    if (!query) return ARTICLES;
    return ARTICLES.filter(
      (a) =>
        a.title.toLowerCase().includes(query)
        || a.keywords.some((k) => k.includes(query))
        || a.paragraphs.some((p) => p.toLowerCase().includes(query)),
    );
  }, [query]);

  const unexplored = FEATURES.filter((f) => !explored.has(f.key) && f.demo);

  return (
    <ScreenStub
      title="Help & Learn"
      purpose="Plain-language answers and guided examples — nothing here touches the real network."
    >
      {/* ---- search ---- */}
      <div className="oi-learn-search">
        <ISearch size={15} style={{ color: 'var(--oi-text-tertiary)' }} />
        <input
          className="oi-input"
          placeholder="Search help — try “verified” or “follow a place”…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search help articles"
        />
      </div>

      {query && (
        <p className="oi-caption" style={{ margin: 'var(--oi-space-3) 0' }}>
          {hits.length} article{hits.length === 1 ? '' : 's'} for “{q.trim()}”
        </p>
      )}

      {!query && (
        <>
          {/* ---- guided examples ---- */}
          <p className="oi-overline" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-3)' }}>
            Guided examples — simulated, clearly labelled
          </p>
          <DemoGrid />

          {/* ---- adaptive: what you haven't touched yet ---- */}
          {unexplored.length > 0 && (
            <section style={{ margin: 'var(--oi-space-6) 0' }}>
              <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>
                You haven't tried yet
              </p>
              <div className="oi-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                {unexplored.map((f) => (
                  <Link key={f.key} href="/help" className="oi-tag" style={{ textDecoration: 'none' }}
                    onClick={(e) => {
                      e.preventDefault();
                      // scroll to demos — the fastest path to exploring
                      document.querySelector('.oi-learn-demos')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}>
                    {f.label}
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* ---- articles ---- */}
      {SECTIONS.map((sec) => {
        const items = hits.filter((a) => a.section === sec);
        if (!items.length) return null;
        return (
          <section key={sec} style={{ marginBottom: 'var(--oi-space-6)' }}>
            <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>{sec}</p>
            <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
              {items.map((a) => {
                const open = openId === a.id;
                return (
                  <article key={a.id} className={`oi-learn-article${open ? ' is-open' : ''}`}>
                    <button className="oi-learn-article__head" onClick={() => setOpenId(open ? null : a.id)}
                      aria-expanded={open}>
                      <span className="oi-card-title">{a.title}</span>
                      <span className="oi-caption">{open ? '−' : '+'}</span>
                    </button>
                    {open && (
                      <div className="oi-learn-article__body">
                        {a.paragraphs.map((p, i) => <p key={i} className="oi-body" style={{ margin: '0 0 var(--oi-space-3)' }}>{p}</p>)}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}

      {query && hits.length === 0 && (
        <EmptyState icon={<IBulb size={30} />} title="No articles match"
          body="Try a simpler word — like “map”, “verified” or “follow”."
          action={{ label: 'Clear search', onPress: () => setQ('') }} />
      )}

      <p className="oi-caption" style={{ marginTop: 'var(--oi-space-6)' }}>
        <ICheck size={12} style={inlineIcon} /> Hints around the app adapt automatically — once you've used a feature, it stops explaining itself.
      </p>
    </ScreenStub>
  );
}
