'use client';

import { ThemeProvider, ToastProvider } from '@our-intel/ui';
import { AuthProvider } from '../lib/auth';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>{children}</AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
