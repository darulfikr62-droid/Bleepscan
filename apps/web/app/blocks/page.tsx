'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, HashLink, Pager } from '@/components/ui';
import { api, fmtNum, timeAgo, type BlockRow } from '@/lib/api';

export default function BlocksPage() {
  const [blocks, setBlocks] = useState<BlockRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (append: boolean, after?: string | null) => {
    try {
      const qs = after ? `?limit=25&cursor=${encodeURIComponent(after)}` : '?limit=25';
      const res = await api<{ blocks: BlockRow[]; next_cursor: string | null }>(`/blocks${qs}`);
      setBlocks((prev) => (append ? [...prev, ...res.blocks] : res.blocks));
      setCursor(res.next_cursor);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const poll = setInterval(() => void load(false), 5000);
    return () => clearInterval(poll);
  }, [load]);

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Explorer</div>
        <h1>Blocks</h1>
        <p>Canonical BLEEP blocks, newest first — every row traceable to the node.</p>
      </div>
      {error && <ErrorBox message={error} />}
      <Panel title={`${fmtNum(blocks.length)} blocks indexed`} flush>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Height</th>
                <th>Hash</th>
                <th>Age</th>
                <th className="num">Txs</th>
                <th>Epoch</th>
                <th>Proposer</th>
                <th>Consensus</th>
              </tr>
            </thead>
            <tbody>
              {blocks.map((b) => (
                <tr key={b.height}>
                  <td>
                    <Link href={`/blocks/${b.height}`}>#{fmtNum(b.height)}</Link>
                  </td>
                  <td>
                    <HashLink href={`/blocks/${b.height}`} value={b.hash} size={10} />
                  </td>
                  <td title={new Date(b.timestamp * 1000).toLocaleString()}>{timeAgo(b.timestamp)}</td>
                  <td className="num">{b.tx_count}</td>
                  <td>{b.epoch ?? '—'}</td>
                  <td>
                    <HashLink href={`/address/${b.proposer ?? ''}`} value={b.proposer} size={7} />
                  </td>
                  <td>
                    <span className="badge muted">
                      {b.consensus_mode ?? '—'}
                      {b.protocol_version ? ` v${b.protocol_version}` : ''}
                    </span>
                  </td>
                </tr>
              ))}
              {loading && blocks.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <Loading />
                  </td>
                </tr>
              )}
              {!loading && blocks.length === 0 && !error && (
                <tr>
                  <td colSpan={7} className="empty">
                    No blocks indexed yet.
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
