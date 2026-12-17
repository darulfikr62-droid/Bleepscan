'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, HashLink } from '@/components/ui';
import { api, fmtNum, fmtTime, statusClass, toBleep, type BlockRow, type ReceiptRow, type TxRow } from '@/lib/api';

interface TxDetail {
  transaction: TxRow & { fee?: number | null; version?: number };
  receipt: ReceiptRow | null;
  block: BlockRow | null;
}

export default function TxDetailPage({ params }: { params: Promise<{ hash: string }> }) {
  const { hash } = use(params);
  const [data, setData] = useState<TxDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<TxDetail>(`/transactions/${hash}`)
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [hash]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading label="Loading transaction…" />;

  const t = data.transaction;
  const r = data.receipt;

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Transaction</div>
        <h1 className="mono" style={{ fontSize: '1.05rem', wordBreak: 'break-all' }}>
          {t.hash}
        </h1>
        <p>
          <Link href="/transactions">← all transactions</Link>
        </p>
      </div>

      <div className="grid cols-2">
        <Panel title="Transaction details">
          <dl className="detail">
            <dt>Status</dt>
            <dd>
              <span className={`badge ${r?.execution_status === 'success' ? 'ok' : 'bad'}`}>
                {r ? `${r.status} · ${r.execution_status}` : 'finalized'}
              </span>
            </dd>
            <dt>Block</dt>
            <dd>
              <Link href={`/blocks/${t.block_height}`}>#{fmtNum(t.block_height)}</Link>
              {r ? <span style={{ color: 'var(--faint)' }}> · {r.confirmations} confirmations</span> : null}
            </dd>
            <dt>Timestamp</dt>
            <dd>{fmtTime(t.timestamp)}</dd>
            <dt>From</dt>
            <dd>
              <Link href={`/address/${t.sender}`} className="mono">
                {t.sender}
              </Link>
            </dd>
            <dt>To</dt>
            <dd>
              <Link href={`/address/${t.receiver}`} className="mono">
                {t.receiver}
              </Link>
            </dd>
            <dt>Amount</dt>
            <dd>
              {toBleep(t.amount)} BLEEP <span style={{ color: 'var(--faint)' }}>({t.amount} microBLEEP)</span>
            </dd>
            <dt>Fee</dt>
            <dd>{t.fee != null ? `${t.fee} microBLEEP` : 'not exposed by node RPC'}</dd>
            <dt>Nonce</dt>
            <dd>{t.nonce ?? '—'}</dd>
            <dt>Chain id</dt>
            <dd className="mono">{t.chain_id ?? '—'}</dd>
            <dt>Version</dt>
            <dd>{t.version ?? '—'}</dd>
          </dl>
        </Panel>

        <Panel title="Execution receipt" hint={r ? 'from /rpc/tx/receipt' : undefined}>
          {r ? (
            <dl className="detail">
              <dt>Execution status</dt>
              <dd>
                <span className={`badge ${r.execution_status === 'success' ? 'ok' : 'bad'}`}>{r.execution_status}</span>
              </dd>
              <dt>Block hash</dt>
              <dd className="mono">{r.block_hash ?? '—'}</dd>
              <dt>Index in block</dt>
              <dd>{r.transaction_index ?? '—'}</dd>
              <dt>Confirmations</dt>
              <dd>{r.confirmations ?? '—'}</dd>
              <dt>State root</dt>
              <dd className="mono">{r.state_root ?? '—'}</dd>
            </dl>
          ) : (
            <div className="empty">Receipt not available (transaction pending or pruned).</div>
          )}
          {data.block ? (
            <div style={{ marginTop: '1rem' }}>
              <dl className="detail">
                <dt>Block proposer</dt>
                <dd className="mono">{data.block.proposer ?? '—'}</dd>
                <dt>Block timestamp</dt>
                <dd>{fmtTime(data.block.timestamp)}</dd>
              </dl>
            </div>
          ) : null}
        </Panel>
      </div>
    </>
  );
}
