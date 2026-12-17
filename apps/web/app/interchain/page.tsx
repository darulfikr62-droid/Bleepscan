'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Panel, Loading, ErrorBox, HashLink, Pager, StatusBadge, Stat } from '@/components/ui';
import { api, fmtNum, timeAgo, toBleep, type InterchainRow, type Stats } from '@/lib/api';

const FILTERS = ['all', 'submitted', 'pending', 'confirmed', 'verified', 'relayed', 'completed', 'failed', 'expired'];

export default function InterchainPage() {
  const [filter, setFilter] = useState('all');
  const [messages, setMessages] = useState<InterchainRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (append: boolean, after?: string | null) => {
      try {
        const parts = [`limit=25`];
        if (filter !== 'all') parts.push(`status=${filter}`);
        if (after) parts.push(`cursor=${encodeURIComponent(after)}`);
        const res = await api<{ messages: InterchainRow[]; next_cursor: string | null }>(
          `/interchain?${parts.join('&')}`,
        );
        setMessages((prev) => (append ? [...prev, ...res.messages] : res.messages));
        setCursor(res.next_cursor);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [filter],
  );

  useEffect(() => {
    setLoading(true);
    setMessages([]);
    void load(false);
    const poll = setInterval(() => void load(false), 4000);
    void api<Stats>('/stats').then(setStats).catch(() => undefined);
    return () => clearInterval(poll);
  }, [load]);

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">BLEEP Connect</div>
        <h1>Interchain explorer</h1>
        <p>
          End-to-end cross-chain operations between BLEEP and Ethereum Sepolia. Completion is only reported when the
          destination is independently verified — source success alone is never enough.
        </p>
      </div>

      <div className="grid cols-4" style={{ marginBottom: '0.9rem' }}>
        <Stat label="Completed" value={fmtNum(stats?.interchain_completed ?? 0)} note="dest receipt verified" accent />
        <Stat label="Total messages" value={fmtNum(stats?.interchain_total ?? 0)} note="all lifecycles" />
        <Stat label="Source network" value="BLEEP" note="Genesis Testnet" />
        <Stat label="Destination" value="Sepolia" note={`chain ${11155111}`} />
      </div>

      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.9rem' }}>
        {FILTERS.map((f) => (
          <button
            key={f}
            className={`btn${filter === f ? ' primary' : ''}`}
            onClick={() => setFilter(f)}
            style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem' }}
          >
            {f}
          </button>
        ))}
      </div>

      {error && <ErrorBox message={error} />}
      <Panel title="Messages" hint={`${messages.length} shown`} flush>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Message id</th>
                <th>Status</th>
                <th>Source state</th>
                <th>Destination state</th>
                <th>Source tx</th>
                <th>Destination tx</th>
                <th className="num">Amount</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {messages.map((m) => (
                <tr key={m.intent_id}>
                  <td>
                    <HashLink href={`/interchain/${m.intent_id}`} value={m.intent_id} size={9} />
                  </td>
                  <td>
                    <StatusBadge status={m.status} />
                  </td>
                  <td className="mono" style={{ fontSize: '0.78rem' }}>
                    {m.source_status ?? '—'}
                  </td>
                  <td className="mono" style={{ fontSize: '0.78rem' }}>
                    {m.dest_status ?? '—'}
                  </td>
                  <td>
                    {m.source_tx_hash ? (
                      <HashLink href={`/transactions/${m.source_tx_hash}`} value={m.source_tx_hash} size={7} />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="mono" style={{ fontSize: '0.78rem' }}>
                    {m.dest_tx_hash ? `${m.dest_tx_hash.slice(0, 12)}…` : '—'}
                  </td>
                  <td className="num">{toBleep(m.amount)}</td>
                  <td>{timeAgo(Math.floor(m.updated_at / 1000))}</td>
                </tr>
              ))}
              {loading && messages.length === 0 && (
                <tr>
                  <td colSpan={8}>
                    <Loading />
                  </td>
                </tr>
              )}
              {!loading && messages.length === 0 && !error && (
                <tr>
                  <td colSpan={8} className="empty">
                    No interchain messages match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager hasMore={!!cursor} onNext={() => void load(true, cursor)} />
      </Panel>
    </>
  );
}
