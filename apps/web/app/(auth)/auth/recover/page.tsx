'use client';

import { Button, Input, useToast } from '@our-intel/ui';

/** Password recovery — email a reset link. */
export default function RecoverPage() {
  const { toast } = useToast();
  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
      <h1 className="oi-title">Recover account</h1>
      <p className="oi-body-sm oi-text-secondary">We will email you a reset link.</p>
      <Input label="Email" type="email" />
      <Button block onClick={() => toast('Reset link sent', 'success')}>Send reset link</Button>
    </div>
  );
}
