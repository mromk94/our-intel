import type { Metadata } from 'next';
import '@our-intel/ui/styles.css';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'Our Intel',
  description: 'The world, reported by the people living in it.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-oi-theme="dark" paints the default before hydration; ThemeProvider
    // then takes over (system preference / stored choice).
    <html lang="en" data-oi-theme="dark" suppressHydrationWarning>
      <body>
        <Providers>
          <div className="oi">{children}</div>
        </Providers>
      </body>
    </html>
  );
}
