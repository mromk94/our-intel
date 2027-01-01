'use client';

import { useEffect } from 'react';
import { ThemeProvider, ToastProvider } from '@our-intel/ui';
import { metrics } from '../lib/metrics';
import { net } from '../lib/net';
import { perf } from '../lib/perf';

export function Providers({ children }: { children: React.ReactNode }) {
  // Install passive monitors once — network sampling, perf profile detection,
  // and the telemetry collector all run before/parallel to first paint; none
  // block render.
  useEffect(() => {
    net.install();
    perf.install();
    metrics.install();
  }, []);

  return (
    <ThemeProvider>
      <ToastProvider>{children}</ToastProvider>
    </ThemeProvider>
  );
}
