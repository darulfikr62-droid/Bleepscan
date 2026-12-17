import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Header, Footer } from '@/components/shell';

export const metadata: Metadata = {
  title: 'BLEEPScan — Explore. Verify. Connect.',
  description:
    'Independent transparency and observability layer for the BLEEP ecosystem: blocks, transactions, accounts, validators and BLEEP Connect interchain activity.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Header />
        <main className="main">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
