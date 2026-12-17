'use client';

import Link from 'next/link';
import { use, useCallback, useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, HashLink, Pager, Stat } from '@/components/ui';
import { api, fmtNum, timeAgo, toBleep, type TxRow } from '@/lib/api';

interface AccountInfo {
  account: {
    address: string;
    balance: string | null;
    nonce: number | null;
    first_seen_height: number | null;
    last_seen_height: number | null;
    tx_count: number;
    sent_count: number;
    received_count: number;
  };
  live_balance: boolean;
  upstream: string;
}

export default function AddressPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [txs, setTxs] = useState<TxRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTxs = useCallback(
    async (append: boolean, after?: string | null) => {
      try {
        const qs = after ? `?limit=25&cursor=${encodeURIComponent(after)}` : '?limit=25';
        const res = await api<{ transactions: TxRow[]; next_cursor: string | null }>(
          `/accounts/${encodeURIComponent(address)}/transactions${qs}`,
        );
        setTxs((prev) => (append ? [...prev, ...res.transactions] : res.transactions));
        setCursor(res.next_cursor);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [address],
  );

  useEffect(() => {
    let alive = true;
    api<AccountInfo>(`/accounts/${encodeURIComponent(address)}`)
      .then((res) => alive && setAccount(res))
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    void loadTxs(false);
    return () => {
      alive = false;
    };
  }, [address, loadTxs]);

  if (error && !account) return <ErrorBox message={error} />;
  if (!account) return <Loading label="Loading account…" />;

  const a = account.account;

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Account</div>
        <h1 className="mono" style={{ fontSize: '1.02rem', wordBreak: 'break-all' }}>
          {a.address}
        </h1>
        <p>
          {account.live_balance ? (
            <span className="badge ok">live balance from node</span>
          ) : (
            <span className="badge warn">indexed balance (node unavailable)</span>
          )}{' '}
          <span className="badge muted">upstream: {account.upstream}</span>
        </p>
      </div>

      <div className="grid cols-4" style={{ marginBottom: '0.9rem' }}>
        <Stat label="Balance" value={`${toBleep(a.balance)}`} note="BLEEP (microBLEEP raw below)" accent />
        <Stat label="Nonce" value={a.nonce ?? '—'} note="next transaction nonce" />
        <Stat label="Transactions" value={fmtNum(a.tx_count)} note={`${fmtNum(a.sent_count)} sent · ${fmtNum(a.received_count)} received`} />
        <Stat
          label="Seen in blocks"
          value={a.first_seen_height != null ? `#${fmtNum(a.first_seen_height)}` : '—'}
          note={a.last_seen_height != null ? `last at #${fmtNum(a.last_seen_height)}` : 'no activity'}
        />
      </div>

      <Panel title="Transaction history" hint="incoming + outgoing" flush>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Hash</th>
                <th>Block</th>
                <th>Age</th>
                <th>Direction</th>
                <th>Counterparty</th>
                <th className="num">Amount (BLEEP)</th>
              </tr>
            </thead>
            <tbody>
              {txs.map((t) => {
                const outgoing = t.sender === a.address;
                return (
                  <tr key={t.hash}>
                    <td>
                      <HashLink href={`/transactions/${t.hash}`} value={t.hash} size={8} />
                    </td>
                    <td>
                      <Link href={`/blocks/${t.block_height}`}>#{fmtNum(t.block_height)}</Link>
                    </td>
                    <td>{timeAgo(t.timestamp)}</td>
                    <td>
                      <span className={`badge ${outgoing ? 'info' : 'ok'}`}>{outgoing ? 'outgoing' : 'incoming'}</span>
                    </td>
                    <td>
                      <HashLink
                        href={`/address/${outgoing ? t.receiver : t.sender}`}
                        value={outgoing ? t.receiver : t.sender}
                        size={9}
                      />
                    </td>
                    <td className="num">{toBleep(t.amount)}</td>
                  </tr>
                );
              })}
              {txs.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty">
                    No indexed transactions for this address.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager hasMore={!!cursor} onNext={() => void loadTxs(true, cursor)} />
      </Panel>
    </>
  );
}
