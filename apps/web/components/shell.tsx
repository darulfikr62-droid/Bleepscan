'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';

const NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/blocks', label: 'Blocks' },
  { href: '/transactions', label: 'Transactions' },
  { href: '/validators', label: 'Validators' },
  { href: '/interchain', label: 'Interchain' },
  { href: '/contracts', label: 'Contracts' },
  { href: '/faucet', label: 'Faucet' },
];

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const [q, setQ] = useState('');

  async function onSearch(e: FormEvent) {
    e.preventDefault();
    const query = q.trim();
    if (!query) return;
    try {
      const res = await api<{ found: boolean; target?: string }>(`/search?q=${encodeURIComponent(query)}`);
      if (res.found && res.target) router.push(res.target);
      else router.push(`/search?q=${encodeURIComponent(query)}`);
    } catch {
      router.push(`/search?q=${encodeURIComponent(query)}`);
    }
  }

  return (
    <header className="header">
      <div className="header-inner">
        <div className="header-top">
          <Link href="/" className="brand" aria-label="BLEEPScan home">
            <img className="brand-mark" src="/bleep-logo.png" alt="" width={25} height={44} />
            <span className="brand-name">BLEEP<span>SCAN</span><small>BLOCKCHAIN EXPLORER</small></span>
          </Link>
          <form className="search" onSubmit={onSearch} role="search">
            <span className="search-icon" aria-hidden="true">⌕</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by address, transaction, block or intent"
              aria-label="Search the explorer"
            />
            <button type="submit">Search <span aria-hidden="true">↗</span></button>
          </form>
        </div>
        <nav className="nav" aria-label="Main navigation">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={
                item.href === '/'
                  ? pathname === '/' ? 'active' : ''
                  : pathname.startsWith(item.href) ? 'active' : ''
              }
              aria-current={(item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)) ? 'page' : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="footer-brand"><img src="/bleep-logo.png" alt="" width={18} height={32} /><span className="brand-line">BLEEPSCAN — Explore. Verify. Connect.</span></div>
      <div>
        An independent transparency and observability layer for the BLEEP ecosystem · read-only · never touches
        validator keys or consensus
      </div>
    </footer>
  );
}

/** Small live indicator driven by the SSE stream (falls back silently). */
export function LivePill({ intervalMs = 5000 }: { intervalMs?: number }) {
  const [height, setHeight] = useState<number | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let closed = false;
    const refresh = async () => {
      try {
        const res = await api<{ latest_indexed_height: number }>('/network');
        if (!closed) setHeight(res.latest_indexed_height);
      } catch {
        /* keep last */
      }
    };
    void refresh();
    const poll = setInterval(refresh, intervalMs);
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/stream');
      es.addEventListener('hello', () => !closed && setLive(true));
      es.addEventListener('update', (ev) => {
        if (closed) return;
        setLive(true);
        try {
          const data = JSON.parse((ev as MessageEvent).data) as { height?: number };
          if (typeof data.height === 'number') setHeight(data.height);
        } catch {
          /* ignore */
        }
      });
      es.onerror = () => !closed && setLive(false);
    } catch {
      /* EventSource unsupported — polling still runs */
    }
    return () => {
      closed = true;
      clearInterval(poll);
      es?.close();
    };
  }, [intervalMs]);

  return (
    <span className="live" title={live ? 'Live stream connected' : 'Polling for updates'}>
      <span className="dot" style={{ background: live ? 'var(--ok)' : 'var(--warn)' }} />
      {height !== null ? `#${height.toLocaleString()}` : 'connecting…'}
    </span>
  );
}
