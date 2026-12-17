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
        <Link href="/" className="brand">
          <span>
            <span className="b1">BLEEP</span>SCAN
          </span>
          <span className="tag">Explore · Verify · Connect</span>
        </Link>
        <nav className="nav">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={
                item.href === '/'
                  ? pathname === '/'
                    ? 'active'
                    : ''
                  : pathname.startsWith(item.href)
                    ? 'active'
                    : ''
              }
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <form className="search" onSubmit={onSearch} role="search">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search hash, height, address, intent id…"
            aria-label="Search the explorer"
          />
          <button type="submit">Search</button>
        </form>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="brand-line">BLEEPSCAN — Explore. Verify. Connect.</div>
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
