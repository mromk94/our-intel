'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, EmptyState, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../../lib/api';

interface DeviceInfo {
  agent: { id: string; clientId: string; name: string; provider: string };
  scopes: { key: string; level: string; approvalRequired: boolean; description: string }[];
  expiresAt: string;
}

const LEVEL_TONE: Record<string, string> = {
  READ: 'var(--oi-text-tertiary)',
  WRITE: 'var(--oi-warn, #d9a441)',
  EXECUTE: 'var(--oi-danger, #e05252)',
};

function DeviceInner() {
  const { toast } = useToast();
  const params = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'APPROVED' | 'DENIED' | null>(null);
  const [busy, setBusy] = useState(false);
  const authed = useMemo(() => Boolean(getToken()), []);

  const lookup = async (userCode: string) => {
    if (!userCode.trim()) return;
    setBusy(true); setError(null);
    const r = await api.post<DeviceInfo>('/v1/connect/device/lookup', { userCode: userCode.trim() });
    setBusy(false);
    if (r.ok && r.data) setInfo(r.data);
    else setError(r.error ?? 'Invalid or expired code');
  };

  // deep link — /connect/device?code=OI-XXXX-XXXX
  useEffect(() => {
    const c = params.get('code');
    if (c && authed) void lookup(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed]);

  const decide = async (approve: boolean) => {
    setBusy(true);
    const r = await api.post<{ status: string }>('/v1/connect/device/decide', {
      userCode: code.trim(), approve,
    });
    setBusy(false);
    if (r.ok && r.data) {
      setDone(r.data.status as 'APPROVED' | 'DENIED');
      if (r.data.status === 'APPROVED') toast('Agent authorized — it can pick up its credentials');
    } else setError(r.error ?? 'Decision failed');
  };

  return (
    <div className="oi-page oi-conn__consent">
      <div className="oi-card oi-conn__consent-card">
        <p className="oi-overline">Device authorization</p>
        <h1 style={{ marginTop: 4 }}>Link an agent</h1>
        {!authed ? (
          <EmptyState
            title="Sign in to continue"
            body="Enter the code your agent is showing after signing in — it pairs the agent to your account."
          />
        ) : done ? (
          <EmptyState
            title={done === 'APPROVED' ? 'Agent linked' : 'Request denied'}
            body={done === 'APPROVED'
              ? 'The agent can now collect its credentials. Manage it anytime in Connect AI.'
              : 'The code is dead — the agent will see the refusal.'}
          />
        ) : !info ? (
          <>
            <p className="oi-text-secondary">
              Enter the code displayed by your agent. It&apos;s short-lived and only
              ever pairs to this account — the agent sees nothing until you approve.
            </p>
            <input
              className="oi-input oi-conn__code"
              placeholder="OI-XXXX-XXXX"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={14}
              autoComplete="off"
              spellCheck={false}
            />
            {error ? <p className="oi-error">{error}</p> : null}
            <div className="oi-conn__row">
              <Button onClick={() => void lookup(code)} disabled={busy || !code.trim()}>
                {busy ? 'Checking…' : 'Look up code'}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="oi-text-secondary">
              <b>{info.agent.name}</b> ({info.agent.provider} · <code>{info.agent.clientId}</code>)
              is asking for these permissions:
            </p>
            <div className="oi-conn__grantlist">
              {info.scopes.map((s) => (
                <div key={s.key} className="oi-conn__grant">
                  <span style={{ color: LEVEL_TONE[s.level] ?? 'inherit' }}>●</span>
                  <div>
                    <b>{s.key}</b>
                    <p className="oi-caption oi-text-secondary" style={{ margin: 0 }}>
                      {s.description}{s.approvalRequired ? ' — you approve each use' : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>
            {error ? <p className="oi-error">{error}</p> : null}
            <div className="oi-conn__row" style={{ marginTop: 8 }}>
              <Button onClick={() => void decide(true)} disabled={busy}>Approve</Button>
              <Button variant="secondary" onClick={() => { setInfo(null); setCode(''); }} disabled={busy}>Different code</Button>
              <Button variant="secondary" onClick={() => void decide(false)} disabled={busy}>Deny</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function DevicePage() {
  return (
    <Suspense fallback={<div className="oi-page" />}>
      <DeviceInner />
    </Suspense>
  );
}
