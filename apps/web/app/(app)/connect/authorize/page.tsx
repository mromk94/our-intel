'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, EmptyState } from '@our-intel/ui';
import { api, getToken } from '../../../../lib/api';

interface ConsentInfo {
  agent: { id: string; clientId: string; name: string; provider: string; agentType: string };
  scopes: { key: string; level: string; approvalRequired: boolean; description: string }[];
  redirectUri: string;
}

const LEVEL_TONE: Record<string, string> = {
  READ: 'var(--oi-text-tertiary)',
  WRITE: 'var(--oi-warn, #d9a441)',
  EXECUTE: 'var(--oi-danger, #e05252)',
};

function ConsentInner() {
  const params = useSearchParams();
  const [info, setInfo] = useState<ConsentInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const authed = useMemo(() => Boolean(getToken()), []);

  // OAuth passes `scope` (space-delimited) or repeated `scopes` — accept both.
  const scopes = useMemo(() => {
    const all = params.getAll('scopes');
    const single = params.get('scope');
    return [...all, ...(single ? single.split(' ').filter(Boolean) : [])];
  }, [params]);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    const copy = ['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method'];
    for (const k of copy) { const v = params.get(k); if (v) q.set(k, v); }
    for (const s of scopes) q.append('scopes', s);
    return q;
  }, [params, scopes]);

  useEffect(() => {
    if (!authed) return;
    void api.get<ConsentInfo>(`/v1/connect/oauth/authorize-info?${query.toString()}`)
      .then((r) => { if (r.ok && r.data) setInfo(r.data); else setError(r.error ?? 'Invalid authorization request'); });
  }, [authed, query]);

  const decide = async (approve: boolean) => {
    setBusy(true);
    const r = await api.post<{ redirectUri: string }>('/v1/connect/oauth/decide', {
      client_id: params.get('client_id'),
      redirect_uri: params.get('redirect_uri'),
      scopes,
      code_challenge: params.get('code_challenge'),
      code_challenge_method: params.get('code_challenge_method') ?? undefined,
      state: params.get('state') ?? undefined,
      approve,
    });
    if (r.ok && r.data?.redirectUri) {
      window.location.assign(r.data.redirectUri);
      return;
    }
    setBusy(false);
    setError(r.error ?? 'Decision failed');
  };

  const host = useMemo(() => {
    try { return info ? new URL(info.redirectUri).host : ''; } catch { return ''; }
  }, [info]);

  return (
    <div className="oi-page oi-conn__consent">
      <div className="oi-card oi-conn__consent-card">
        <p className="oi-overline">Authorization request</p>
        {!authed ? (
          <EmptyState
            title="Sign in to continue"
            body="An external agent is requesting access to your OUR INTEL account. Sign in, then reopen the link your agent gave you."
          />
        ) : error ? (
          <EmptyState title="Request refused" body={error} />
        ) : !info ? (
          <EmptyState title="Checking the request…" body="Validating the agent identity, redirect and PKCE challenge." />
        ) : (
          <>
            <h1 style={{ marginTop: 4 }}>{info.agent.name}</h1>
            <p className="oi-text-secondary">
              <b>{info.agent.provider}</b> · {info.agent.agentType.toLowerCase()} ·{' '}
              <code>{info.agent.clientId}</code> is asking to act on your behalf.
              It will never see your password — it receives scoped, revocable credentials.
            </p>
            <div className="oi-conn__grantlist">
              {info.scopes.map((s) => (
                <div key={s.key} className="oi-conn__grant">
                  <span style={{ color: LEVEL_TONE[s.level] ?? 'inherit' }}>●</span>
                  <div>
                    <b>{s.key}</b>
                    <p className="oi-caption oi-text-secondary" style={{ margin: 0 }}>
                      {s.description}
                      {s.approvalRequired ? ' — you approve each use' : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>
            <p className="oi-caption oi-text-tertiary">
              If you approve, you will be returned to <b>{host}</b>. You can review or
              disconnect this agent at any time in <Link href="/connect">Connect AI</Link>.
            </p>
            <div className="oi-conn__row" style={{ marginTop: 8 }}>
              <Button onClick={() => void decide(true)} disabled={busy}>Approve access</Button>
              <Button variant="secondary" onClick={() => void decide(false)} disabled={busy}>Deny</Button>
            </div>
          </>
        )}
        {!authed ? (
          <div style={{ marginTop: 12 }}>
            <Link href="/auth/login"><Button>Sign in</Button></Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function AuthorizePage() {
  return (
    <Suspense fallback={<div className="oi-page" />}>
      <ConsentInner />
    </Suspense>
  );
}
