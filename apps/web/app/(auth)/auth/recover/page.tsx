'use client';

import { useState } from 'react';
import { Button, Input, useToast } from '@our-intel/ui';
import { api } from '../../../../lib/api';

/** Password recovery — email a reset link. */
export default function RecoverPage() {
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit() {
    setBusy(true);
    const res = await api.post('/v1/auth/recover', { email }, false);
    setBusy(false);
    if (res.ok) {
      setSent(true);
      toast('Reset link sent', 'success');
    } else {
      toast(res.error ?? 'Something went wrong', 'error');
    }
  }

  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Recover account</h1>
      {sent ? (
        <p className="oi-body-sm oi-text-secondary">
          If an account exists for that address, a reset link is on its way.
          The link expires in 1 hour.
        </p>
      ) : (
        <>
          <p className="oi-body-sm oi-text-secondary">We will email you a reset link.</p>
          <Input
            label="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button block loading={busy} onClick={submit}>Send reset link</Button>
        </>
      )}
    </div>
  );
}
