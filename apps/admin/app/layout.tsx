import type { Metadata } from 'next';
import '@our-intel/ui/styles.css';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'Our Intel Admin',
  description: 'Our Intel administrative console.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-oi-theme="dark" suppressHydrationWarning>
      <body>
        <Providers>
          <div className="oi">{children}</div>
        </Providers>
      </body>
    </html>
  );
}
