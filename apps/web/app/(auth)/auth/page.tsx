'use client';

import Link from 'next/link';
import { Button } from '@our-intel/ui';

/** Welcome — brand entry: create account / sign in / browse as guest. */
export default function WelcomePage() {
  return (
    <div className="oi-stack" style={{ gap: 'var(--oi-space-5)' }}>
      <p className="oi-overline" style={{ color: 'var(--oi-accent-primary)' }}>OUR INTEL</p>
      <h1 className="oi-display">The world, reported by the people living in it.</h1>
      <p className="oi-body-sm oi-text-secondary">
        Community-sourced intelligence — verified by the crowd, grounded in place.
      </p>
      <Link href="/auth/register"><Button block>Create account</Button></Link>
      <Link href="/auth/login"><Button block variant="secondary">Sign in</Button></Link>
      <Link href="/" className="oi-meta" style={{ textAlign: 'center' }}>Browse as guest</Link>
    </div>
  );
}
