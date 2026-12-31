'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Input } from '@our-intel/ui';

/** Login → app. */
export default function LoginPage() {
  const router = useRouter();
  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Sign in</h1>
      <Input label="Email or @handle" />
      <Input label="Password" type="password" />
      <p className="oi-meta" style={{ textAlign: 'right' }}>
        <Link href="/auth/recover">Forgot password?</Link>
      </p>
      <Button block onClick={() => router.push('/')}>Sign in</Button>
    </div>
  );
}
