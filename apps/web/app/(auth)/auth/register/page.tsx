'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { friendlyError } from '../../../../lib/plain';
import { useState } from 'react';
import { Button, Input } from '@our-intel/ui';
import { api, setToken } from '../../../../lib/api';

/** Registration → email verification. */
export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await api.post<{ token: string }>(
      '/v1/auth/register',
      { email, handle: handle.replace(/^@/, ''), password },
      false,
    );
    setBusy(false);
    if (!res.ok || !res.data?.token) {
      setError(friendlyError(res.error, 'Couldn\'t create your account — check your details and try again.'));
      return;
    }
    setToken(res.data.token);
    router.push('/auth/verify');
  }

  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Create account</h1>
      <Input
        label="Email"
        type="email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Input
        label="Handle"
        placeholder="@yourname"
        value={handle}
        onChange={(e) => setHandle(e.target.value)}
        hint="3–20 chars: a-z 0-9 _ ."
      />
      <Input
        label="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        hint="At least 8 characters"
      />
      {error && <p className="oi-meta" style={{ color: 'var(--oi-danger)' }}>{error}</p>}
      <Button block loading={busy} onClick={submit}>
        Continue
      </Button>
      <p className="oi-meta">
        Already have an account? <Link href="/auth/login">Sign in</Link>
      </p>
    </div>
  );
}
