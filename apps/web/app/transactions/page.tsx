'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, HashLink, Pager } from '@/components/ui';
import { api, fmtNum, timeAgo, toBleep, type TxRow } from '@/lib/api';

export default function TransactionsPage() {
  const [txs, setTxs] = useState<TxRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (append: boolean, after?: string | null) => {
    try {
      const qs = after ? `?limit=25&cursor=${encodeURIComponent(after)}` : '?limit=25';
      const res = await api<{ transactions: TxRow[]; next_cursor: string | null }>(`/transactions${qs}`);
      setTxs((prev) => (append ? [...prev, ...res.transactions] : res.transactions));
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
        <h1>Transactions</h1>
        <p>Confirmed canonical transactions — sender, receiver, amount, fee-bearing nonce and execution status.</p>
      </div>
      {error && <ErrorBox message={error} />}
      <Panel title={`${fmtNum(txs.length)} transactions shown`} flush>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Hash</th>
                <th>Block</th>
                <th>Age</th>
                <th>From</th>
                <th>To</th>
                <th className="num">Amount (BLEEP)</th>
                <th className="num">Nonce</th>
              </tr>
            </thead>
            <tbody>
              {txs.map((t) => (
                <tr key={t.hash}>
                  <td>
                    <HashLink href={`/transactions/${t.hash}`} value={t.hash} size={9} />
                  </td>
                  <td>
                    <Link href={`/blocks/${t.block_height}`}>#{fmtNum(t.block_height)}</Link>
                  </td>
                  <td title={new Date(t.timestamp * 1000).toLocaleString()}>{timeAgo(t.timestamp)}</td>
                  <td>
                    <HashLink href={`/address/${t.sender}`} value={t.sender} size={8} />
                  </td>
                  <td>
                    <HashLink href={`/address/${t.receiver}`} value={t.receiver} size={8} />
                  </td>
                  <td className="num">{toBleep(t.amount)}</td>
                  <td className="num">{t.nonce ?? '—'}</td>
                </tr>
              ))}
              {loading && txs.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <Loading />
                  </td>
                </tr>
              )}
              {!loading && txs.length === 0 && !error && (
                <tr>
                  <td colSpan={7} className="empty">
                    No transactions indexed yet.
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
