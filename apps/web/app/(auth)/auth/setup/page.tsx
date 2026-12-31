'use client';

import { useRouter } from 'next/navigation';
import { Button, Input } from '@our-intel/ui';

/** Account setup — handle, display name, home location → app. */
export default function SetupPage() {
  const router = useRouter();
  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Set up your profile</h1>
      <Input label="Display name" />
      <Input label="Username" placeholder="@handle" />
      <Input label="Home location" hint="City or area you report from" />
      <Button block onClick={() => router.push('/')}>Start reporting</Button>
    </div>
  );
}
