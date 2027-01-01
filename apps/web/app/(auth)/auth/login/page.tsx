'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { friendlyError } from '../../../../lib/plain';
import { useState } from 'react';
import { Button, Input } from '@our-intel/ui';
import { api, setToken } from '../../../../lib/api';

/** Login → app. */
export default function LoginPage() {
  const router = useRouter();
  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await api.post<{ token: string }>(
      '/v1/auth/login',
      { identity, password },
      false,
    );
    setBusy(false);
    if (!res.ok || !res.data?.token) {
      setError(friendlyError(res.error, 'Couldn\'t sign you in — check your details and try again.'));
      return;
    }
    setToken(res.data.token);
    router.push('/');
  }

  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Sign in</h1>
      <Input
        label="Email or @handle"
        value={identity}
        onChange={(e) => setIdentity(e.target.value)}
        autoComplete="username"
      />
      <Input
        label="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password"
      />
      {error && <p className="oi-meta" style={{ color: 'var(--oi-danger)' }}>{error}</p>}
      <p className="oi-meta" style={{ textAlign: 'right' }}>
        <Link href="/auth/recover">Forgot password?</Link>
      </p>
      <Button block loading={busy} onClick={submit}>
        Sign in
      </Button>
    </div>
  );
}
