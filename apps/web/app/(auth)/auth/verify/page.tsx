'use client';

import { useRouter } from 'next/navigation';
import { Button, Input } from '@our-intel/ui';

/** Email/phone verification — shared 6-digit code entry. */
export default function VerifyPage() {
  const router = useRouter();
  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Verify email</h1>
      <p className="oi-body-sm oi-text-secondary">
        Enter the 6-digit code sent to your email address.
      </p>
      <Input placeholder="––––––" inputMode="numeric" maxLength={6} />
      <Button block onClick={() => router.push('/auth/setup')}>Verify</Button>
      <Button block variant="ghost">Resend code</Button>
    </div>
  );
}
