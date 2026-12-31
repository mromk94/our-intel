'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Input } from '@our-intel/ui';

/** Registration → email verification. */
export default function RegisterPage() {
  const router = useRouter();
  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Create account</h1>
      <Input label="Email" type="email" placeholder="you@example.com" />
      <Input label="Password" type="password" hint="At least 12 characters" />
      <Button block onClick={() => router.push('/auth/verify')}>Continue</Button>
      <p className="oi-meta">
        Already have an account? <Link href="/auth/login">Sign in</Link>
      </p>
    </div>
  );
}
