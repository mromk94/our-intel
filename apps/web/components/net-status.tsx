'use client';

import { useEffect, useState } from 'react';
import { useNetwork } from '../lib/net';
import { perf } from '../lib/perf';
import { outboxList, installOutboxFlush } from '../lib/offline';
import { IInbox } from './icons';

/**
 * Subtle network status banner (Prompt 09) — sits under the app header.
 * Friendly, non-technical copy only. Also owns the outbox flush
 * subscription so queued reports send on reconnect from any screen.
 */
export function NetStatus() {
  const { quality, dataSaver } = useNetwork();
  const [pending, setPending] = useState(0);
  const [wasOffline, setWasOffline] = useState(false);

  // Boot the device-capability assessment — sets <html data-perf>.
  useEffect(() => { perf.install(); }, []);

  useEffect(() => {
    installOutboxFlush(() => setPending(outboxList().filter((i) => i.status !== 'published').length));
    setPending(outboxList().filter((i) => i.status !== 'published').length);
    const t = setInterval(() => setPending(outboxList().filter((i) => i.status !== 'published').length), 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (quality === 'offline') setWasOffline(true);
    else if (wasOffline) {
      const t = setTimeout(() => setWasOffline(false), 4000);
      return () => clearTimeout(t);
    }
  }, [quality, wasOffline]);

  let msg: string | null = null;
  let kind: 'off' | 'weak' | 'ok' = 'ok';
  if (quality === 'offline') {
    msg = "You're offline. Showing saved reports — anything you write is kept on this device.";
    kind = 'off';
  } else if (wasOffline) {
    msg = "You're back online — sending anything that was waiting.";
    kind = 'ok';
  } else if (quality === 'poor') {
    msg = 'Connection is very weak. Loading text first — media will wait.';
    kind = 'weak';
  } else if (quality === 'limited') {
    msg = 'Connection is weak. Keeping data use low.';
    kind = 'weak';
  }

  if (!msg && pending === 0 && !dataSaver) return null;

  return (
    <div className={`oi-netbar oi-netbar--${kind}`} role="status" aria-live="polite">
      {msg && <span>{msg}</span>}
      {pending > 0 && (
        <span className="oi-netbar__chip">
          <IInbox size={13} /> {pending} report{pending > 1 ? 's' : ''} waiting to send
        </span>
      )}
      {dataSaver && !msg && pending === 0 && (
        <span>🍃 Data Saver is on — images and video are kept small.</span>
      )}
    </div>
  );
}
