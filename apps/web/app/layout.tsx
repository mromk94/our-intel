import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Our Intel',
  description: 'The world, reported by the people living in it.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
