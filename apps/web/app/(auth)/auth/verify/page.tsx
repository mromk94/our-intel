'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Button } from '@our-intel/ui';
import { api } from '../../../../lib/api';

function VerifyInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [state, setState] = useState<'idle' | 'working' | 'ok' | 'fail'>('idle');
  const [error, setError] = useState<string | null>(null);

  const token = params.get('token');

  useEffect(() => {
    if (!token) return;
    setState('working');
    api.post('/v1/auth/verify-email', { token }, false).then((res) => {
      if (res.ok) setState('ok');
      else {
        setState('fail');
        setError(res.error ?? 'Verification failed');
      }
    });
  }, [token]);

  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Verify email</h1>
      {token ? (
        <p className="oi-body-sm oi-text-secondary">
          {state === 'working' && 'Confirming your address…'}
          {state === 'ok' && 'Email verified — your account is ready.'}
          {state === 'fail' && (error ?? 'The link is invalid or expired.')}
        </p>
      ) : (
        <p className="oi-body-sm oi-text-secondary">
          We emailed you a verification link — open it on this device to confirm
          your address.
        </p>
      )}
      {state === 'ok' && (
        <Button block onClick={() => router.push('/auth/setup')}>Continue</Button>
      )}
      {state === 'fail' && (
        <Button block onClick={() => api.post('/v1/auth/verify-email/send').then(() => setState('idle'))}>
          Resend verification email
        </Button>
      )}
    </div>
  );
}

/** Email verification — consumes ?token= links. */
export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyInner />
    </Suspense>
  );
}
