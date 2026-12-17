'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, HashLink } from '@/components/ui';
import { api, fmtNum, fmtTime, toBleep, type BlockRow, type ReceiptRow, type TxRow } from '@/lib/api';

export default function BlockDetailPage({ params }: { params: Promise<{ height: string }> }) {
  const { height } = use(params);
  const [block, setBlock] = useState<BlockRow | null>(null);
  const [txs, setTxs] = useState<TxRow[]>([]);
  const [receipts, setReceipts] = useState<ReceiptRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ block: BlockRow; transactions: TxRow[]; receipts: ReceiptRow[] }>(`/blocks/${height}`)
      .then((res) => {
        if (!alive) return;
        setBlock(res.block);
        setTxs(res.transactions);
        setReceipts(res.receipts);
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [height]);

  if (error) return <ErrorBox message={error} />;
  if (!block) return <Loading label={`Loading block #${height}…`} />;

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Block</div>
        <h1>#{fmtNum(block.height)}</h1>
        <p>
          <Link href="/blocks">← all blocks</Link>
        </p>
      </div>

      <div className="grid cols-2">
        <Panel title="Block information" hint={block.shard_id !== null ? `shard ${block.shard_id}` : undefined}>
          <dl className="detail">
            <dt>Height</dt>
            <dd>#{fmtNum(block.height)}</dd>
            <dt>Hash</dt>
            <dd className="mono">{block.hash}</dd>
            <dt>Previous hash</dt>
            <dd className="mono">{block.previous_hash ?? '—'}</dd>
            <dt>Timestamp</dt>
            <dd>
              {fmtTime(block.timestamp)} ({timeAgoText(block.timestamp)})
            </dd>
            <dt>Transactions</dt>
            <dd>{block.tx_count}</dd>
            <dt>Epoch</dt>
            <dd>{block.epoch ?? '—'}</dd>
            <dt>Proposer</dt>
            <dd className="mono">{block.proposer ?? '—'}</dd>
            <dt>Merkle root</dt>
            <dd className="mono">{block.merkle_root ?? '—'}</dd>
            <dt>Consensus</dt>
            <dd>
              {block.consensus_mode ?? '—'} · protocol {block.protocol_version ?? '—'}
            </dd>
          </dl>
        </Panel>

        <Panel title={`Transactions in block (${txs.length})`} flush>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Hash</th>
                  <th>From → To</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {txs.map((t) => {
                  const r = receipts.find((x) => x.transaction_hash === t.hash);
                  return (
                    <tr key={t.hash}>
                      <td>
                        <HashLink href={`/transactions/${t.hash}`} value={t.hash} size={8} />
                      </td>
                      <td className="mono" style={{ fontSize: '0.78rem' }}>
                        <Link href={`/address/${t.sender}`}>{t.sender.slice(0, 10)}…</Link> →{' '}
                        <Link href={`/address/${t.receiver}`}>{t.receiver.slice(0, 10)}…</Link>
                      </td>
                      <td className="num">{toBleep(t.amount)}</td>
                      <td>
                        <span className={`badge ${r?.execution_status === 'success' ? 'ok' : 'muted'}`}>
                          {r?.execution_status ?? 'finalized'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {txs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty">
                      This block contains no transactions.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  );
}

function timeAgoText(ts: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}
