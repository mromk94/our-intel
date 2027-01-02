'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../../lib/api';

/* ---- types ---- */

interface ProviderAdapter {
  key: string; name: string; initials: string; color: string; tagline: string;
  transport: 'mcp' | 'mcp-proxy' | 'rest' | 'hybrid';
  authModes: string[];
  status: 'supported' | 'manual' | 'limited';
  statusNote: string;
  steps: string[];
  needsCredentials: boolean; needsClientCreds: boolean;
  oauthRedirectUris?: string[];
  capabilities: string[]; requirements: string[];
  troubleshooting: { q: string; a: string }[];
}
interface ProviderStatus {
  key: string;
  agents: { id: string; clientId: string; name: string; status: string }[];
  connected: boolean;
  connections: { id: string; status: string; permissionProfile: string | null; lastActivityAt: string | null; expiresAt: string | null }[];
}
interface ProvisionResult {
  agent: { id: string; clientId: string; name: string; provider: string; status: string };
  clientId: string; clientSecret: string | null;
  connection: { id: string; status: string; permissionProfile?: string | null };
  credentials: { accessToken: string; refreshToken: string; expiresIn?: number };
  adapter: ProviderAdapter;
}

const STATUS_TONE: Record<ProviderAdapter['status'], { label: string; color: string }> = {
  supported: { label: 'Supported', color: 'var(--oi-ok, #3fb27f)' },
  manual: { label: 'Manual setup', color: 'var(--oi-accent, #6ea8fe)' },
  limited: { label: 'Limited', color: 'var(--oi-warn, #d9a441)' },
};

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

export default function ConnectAiPage() {
  const { toast } = useToast();
  const [providers, setProviders] = useState<ProviderAdapter[]>([]);
  const [statuses, setStatuses] = useState<Record<string, ProviderStatus>>({});
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [helpFor, setHelpFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ key: string; result: ProvisionResult } | null>(null);
  const [preset, setPreset] = useState('research_assistant');

  const load = useCallback(async () => {
    if (!getToken()) { setLoading(false); return; }
    const r = await api.get<{ providers: ProviderAdapter[]; statuses: Record<string, ProviderStatus> }>(
      '/connect/providers/onboarding',
    );
    if (r.ok && r.data) { setProviders(r.data.providers); setStatuses(r.data.statuses); }
    else toast(r.error ?? 'Could not load providers');
    setLoading(false);
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const provision = async (p: ProviderAdapter) => {
    setBusy(p.key);
    const r = await api.post<ProvisionResult>(`/v1/connect/providers/${p.key}/provision`, {
      preset,
      secret: p.needsClientCreds,
    });
    setBusy(null);
    if (!r.ok || !r.data) { toast(r.error ?? 'Provisioning failed'); return; }
    if (p.needsCredentials || r.data.clientSecret) setReveal({ key: p.key, result: r.data });
    else toast(`${p.name} connector ready`);
    void load();
  };

  const copy = (v: string, label: string) => {
    void navigator.clipboard?.writeText(v).then(() => toast(`${label} copied`));
  };

  if (loading) return <div className="oi-page"><p className="oi-text-secondary">Loading integrations…</p></div>;

  const connectedCount = Object.values(statuses).filter((s) => s.connected).length;

  return (
    <div className="oi-page">
      <header className="oi-page__head">
        <p className="oi-overline">OUR INTEL CONNECT</p>
        <h1>Connect your AI</h1>
        <p className="oi-text-secondary">
          Bring your own assistant. Each integration below is implemented against the
          provider&rsquo;s real requirements — OAuth discovery, MCP transport or scoped
          REST — never a simulated connection.
        </p>
      </header>

      {connectedCount > 0 ? (
        <section className="oi-card oi-conn__section" style={{ borderColor: 'var(--oi-ok, #3fb27f)' }}>
          <div className="oi-conn__head"><h2>Your AI is now connected to OUR INTEL.</h2></div>
          <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
            {connectedCount} provider{connectedCount > 1 ? 's' : ''} holding a live grant.
            Agents act only under the scopes you approved — review them any time.
          </p>
          <div className="oi-conn__row">
            <Link href="/connect"><Button size="sm">Manage agents</Button></Link>
            <Link href="/developers/docs"><Button size="sm" variant="ghost">API docs</Button></Link>
          </div>
        </section>
      ) : null}

      {providers.map((p) => {
        const st = statuses[p.key];
        const conn = st?.connections.find((c) => c.status === 'ACTIVE');
        const tone = STATUS_TONE[p.status];
        const stepsOpen = expanded === p.key;
        const helpOpen = helpFor === p.key;
        return (
          <section key={p.key} className="oi-card oi-conn__section">
            <div className="oi-conn__row" style={{ alignItems: 'flex-start' }}>
              <span
                aria-hidden
                style={{
                  width: 44, height: 44, borderRadius: 12, flexShrink: 0,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  background: p.color, color: '#fff', fontWeight: 700, fontSize: 13,
                  letterSpacing: 0.5,
                }}
              >{p.initials}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                  <h2 style={{ margin: 0 }}>{p.name}</h2>
                  <span className="oi-badge" style={{ color: tone.color, borderColor: 'currentColor' }}>
                    {tone.label}
                  </span>
                  {st?.connected ? (
                    <span className="oi-badge" style={{ color: 'var(--oi-ok, #3fb27f)', borderColor: 'currentColor' }}>
                      Connected
                    </span>
                  ) : null}
                </div>
                <p className="oi-caption oi-text-secondary" style={{ margin: '2px 0 0' }}>{p.tagline}</p>
              </div>
              <Button
                size="sm"
                disabled={busy === p.key}
                onClick={() => void provision(p)}
              >
                {busy === p.key ? 'Connecting…' : st?.connected ? 'Re-issue credentials' : 'Connect'}
              </Button>
            </div>

            <p className="oi-caption oi-text-secondary" style={{ margin: '10px 0 0' }}>{p.statusNote}</p>

            {st?.connected && conn ? (
              <div className="oi-conn__row oi-caption" style={{
                marginTop: 10, padding: '8px 10px', borderRadius: 8,
                background: 'color-mix(in srgb, var(--oi-ok, #3fb27f) 8%, transparent)',
                flexWrap: 'wrap',
              }}>
                <span>Grant <b>{conn.status.toLowerCase()}</b></span>
                <span className="oi-text-secondary">·</span>
                <span className="oi-text-secondary">profile {conn.permissionProfile ?? 'custom'}</span>
                <span className="oi-text-secondary">·</span>
                <span className="oi-text-secondary">last activity {fmt(conn.lastActivityAt)}</span>
                {conn.expiresAt ? (
                  <>
                    <span className="oi-text-secondary">·</span>
                    <span className="oi-text-secondary">expires {fmt(conn.expiresAt)}</span>
                  </>
                ) : null}
                <span className="oi-text-secondary">·</span>
                <Link href="/connect" className="oi-caption">manage</Link>
              </div>
            ) : null}

            <div className="oi-conn__row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
              {!st?.connected ? (
                <label className="oi-caption oi-text-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  Permission profile
                  <select className="oi-select" value={preset} onChange={(e) => setPreset(e.target.value)}>
                    <option value="observer">Observer — read only</option>
                    <option value="research_assistant">Research assistant</option>
                    <option value="community_assistant">Community assistant</option>
                    <option value="reporting_assistant">Reporting assistant</option>
                  </select>
                </label>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => setExpanded(stepsOpen ? null : p.key)}>
                {stepsOpen ? 'Hide setup' : 'Setup instructions'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setHelpFor(helpOpen ? null : p.key)}>
                {helpOpen ? 'Hide help' : `Troubleshooting (${p.troubleshooting.length})`}
              </Button>
            </div>

            {stepsOpen ? (
              <div style={{ marginTop: 10 }}>
                <ol className="oi-caption oi-text-secondary" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                  {p.steps.map((s, i) => <li key={i} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{s}</li>)}
                </ol>
                {p.requirements.length ? (
                  <div style={{ marginTop: 10 }}>
                    <p className="oi-caption" style={{ margin: '0 0 4px', fontWeight: 600 }}>Requirements</p>
                    <ul className="oi-caption oi-text-secondary" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
                      {p.requirements.map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  </div>
                ) : null}
                <div style={{ marginTop: 10 }}>
                  <p className="oi-caption" style={{ margin: '0 0 4px', fontWeight: 600 }}>What it can do</p>
                  <ul className="oi-caption oi-text-secondary" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
                    {p.capabilities.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </div>
              </div>
            ) : null}

            {helpOpen ? (
              <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
                {p.troubleshooting.map((t, i) => (
                  <div key={i} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--oi-line, rgba(127,127,127,.2))' }}>
                    <p className="oi-caption" style={{ margin: 0, fontWeight: 600 }}>{t.q}</p>
                    <p className="oi-caption oi-text-secondary" style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{t.a}</p>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}

      {!loading && providers.length === 0 ? (
        <EmptyState title="No integrations" body="The provider catalog is unavailable right now." />
      ) : null}

      {/* one-time credential reveal */}
      {reveal ? (
        <div
          role="dialog" aria-modal="true" aria-label="Credentials"
          style={{
            position: 'fixed', inset: 0, zIndex: 60, display: 'grid', placeItems: 'center',
            background: 'rgba(0,0,0,.55)', padding: 16,
          }}
          onClick={() => setReveal(null)}
        >
          <div
            className="oi-card"
            style={{ maxWidth: 560, width: '100%', padding: 20, maxHeight: '85vh', overflow: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ marginTop: 0 }}>{reveal.result.adapter.name} credentials</h2>
            <p className="oi-caption oi-text-secondary">
              Shown once — store these in your AI client now. You can rotate them later
              from Connect AI → the connection.
            </p>
            {([
              ['Client ID', reveal.result.clientId],
              ['Client secret', reveal.result.clientSecret],
              ['Access token', reveal.result.credentials.accessToken],
              ['Refresh token', reveal.result.credentials.refreshToken],
            ] as [string, string | null][])
              .filter(([, v]) => v)
              .map(([label, v]) => (
                <div key={label} style={{ marginTop: 10 }}>
                  <p className="oi-caption" style={{ margin: '0 0 4px', fontWeight: 600 }}>{label}</p>
                  <div className="oi-conn__row" style={{ gap: 8 }}>
                    <code
                      className="oi-caption"
                      style={{
                        flex: 1, padding: '6px 8px', borderRadius: 6, wordBreak: 'break-all',
                        background: 'var(--oi-surface-2, rgba(127,127,127,.08))',
                      }}
                    >{v}</code>
                    <Button size="sm" variant="ghost" onClick={() => copy(v!, label)}>Copy</Button>
                  </div>
                </div>
              ))}
            <div className="oi-conn__row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
              <Button size="sm" onClick={() => setReveal(null)}>Done</Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
