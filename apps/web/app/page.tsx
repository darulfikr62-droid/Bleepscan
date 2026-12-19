'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Panel, Stat, Loading, ErrorBox, HashLink, StatusBadge } from '@/components/ui';
import { LivePill } from '@/components/shell';
import {
  api,
  fmtNum,
  timeAgo,
  toBleep,
  type BlockRow,
  type InterchainRow,
  type NetworkInfo,
  type Stats,
  type TxRow,
} from '@/lib/api';

export default function DashboardPage() {
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [blocks, setBlocks] = useState<BlockRow[]>([]);
  const [txs, setTxs] = useState<TxRow[]>([]);
  const [interchain, setInterchain] = useState<InterchainRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [n, s, b, t, ic] = await Promise.all([
        api<NetworkInfo>('/network'),
        api<Stats>('/stats'),
        api<{ blocks: BlockRow[] }>('/blocks?limit=8'),
        api<{ transactions: TxRow[] }>('/transactions?limit=8'),
        api<{ messages: InterchainRow[] }>('/interchain?limit=6'),
      ]);
      setNetwork(n);
      setStats(s);
      setBlocks(b.blocks);
      setTxs(t.transactions);
      setInterchain(ic.messages);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const poll = setInterval(refresh, 5000);
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/stream');
      es.addEventListener('update', () => void refresh());
    } catch {
      /* polling covers it */
    }
    return () => {
      clearInterval(poll);
      es?.close();
    };
  }, [refresh]);

  if (error) return <ErrorBox message={`Explorer API unavailable: ${error}`} />;
  if (!network || !stats) return <Loading label="Connecting to BLEEPSCAN…" />;

  const upstreamBleep = network.upstream.bleep;
  const upstreamSepolia = network.upstream.sepolia;

  return (
    <>
      <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> {network.name} / OVERVIEW</div>
          <h1>Network overview<span className="heading-period">.</span></h1>
          <p>
            A clear view of the BLEEP network, from the latest blocks to cross-chain activity.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <LivePill />
          <span className={`badge ${upstreamBleep === 'live' ? 'ok' : 'warn'}`}>
            BLEEP: {upstreamBleep === 'live' ? 'live node' : 'local simulator'}
          </span>
          <span className={`badge ${upstreamSepolia === 'live' ? 'ok' : 'info'}`}>
            Sepolia: {upstreamSepolia === 'live' ? 'live RPC' : 'fixture feed'}
          </span>
        </div>
      </div>

      <div className="section-heading"><div><span className="section-kicker">THE BIG PICTURE</span><h2>Network at a glance</h2></div><span className="section-note">Updated automatically</span></div>
      <div className="grid cols-4" style={{ marginBottom: '0.9rem' }}>
        <Stat label="Latest block" value={`#${fmtNum(stats.latest_height)}`} note={stats.avg_block_time_ms ? `~${(stats.avg_block_time_ms / 1000).toFixed(1)}s block time` : 'indexed tip'} accent />
        <Stat label="Total transactions" value={fmtNum(stats.total_transactions)} note={`${fmtNum(stats.transactions_last_hour)} in the last hour`} />
        <Stat label="Validators" value={fmtNum(stats.validator_count)} note={`${fmtNum(stats.total_accounts)} accounts observed`} />
        <Stat
          label="Interchain completed"
          value={`${fmtNum(stats.interchain_completed)} / ${fmtNum(stats.interchain_total)}`}
          note="destination independently verified"
        />
      </div>

      <div className="section-heading activity-heading"><div><span className="section-kicker">ON-CHAIN ACTIVITY</span><h2>Latest on BLEEP</h2></div><span className="section-note">The latest indexed activity</span></div>
      <div className="grid cols-2">
        <Panel title="Latest blocks" hint={<Link href="/blocks">view all →</Link>} flush>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Height</th>
                  <th>Age</th>
                  <th>Txs</th>
                  <th>Proposer</th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((b) => (
                  <tr key={b.height}>
                    <td>
                      <Link href={`/blocks/${b.height}`}>#{fmtNum(b.height)}</Link>
                    </td>
                    <td>{timeAgo(b.timestamp)}</td>
                    <td className="num">{b.tx_count}</td>
                    <td>
                      <HashLink href={`/address/${b.proposer ?? ''}`} value={b.proposer} size={8} />
                    </td>
                  </tr>
                ))}
                {blocks.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty">
                      Waiting for the indexer…
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Latest transactions" hint={<Link href="/transactions">view all →</Link>} flush>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Hash</th>
                  <th>Block</th>
                  <th>From → To</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {txs.map((t) => (
                  <tr key={t.hash}>
                    <td>
                      <HashLink href={`/transactions/${t.hash}`} value={t.hash} size={8} />
                    </td>
                    <td>
                      <Link href={`/blocks/${t.block_height}`}>#{fmtNum(t.block_height)}</Link>
                    </td>
                    <td className="mono" style={{ fontSize: '0.78rem' }}>
                      <Link href={`/address/${t.sender}`}>{t.sender.slice(0, 10)}…</Link> →{' '}
                      <Link href={`/address/${t.receiver}`}>{t.receiver.slice(0, 10)}…</Link>
                    </td>
                    <td className="num">{toBleep(t.amount)}</td>
                  </tr>
                ))}
                {txs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty">
                      Waiting for transactions…
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <div style={{ marginTop: '0.9rem' }}>
        <Panel title="Interchain activity — BLEEP ⇄ Ethereum Sepolia" hint={<Link href="/interchain">explorer →</Link>} flush>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Message id</th>
                  <th>Status</th>
                  <th>Source</th>
                  <th>Destination</th>
                  <th className="num">Amount</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {interchain.map((m) => (
                  <tr key={m.intent_id}>
                    <td>
                      <HashLink href={`/interchain/${m.intent_id}`} value={m.intent_id} size={10} />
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
                    <td className="num">{toBleep(m.amount)}</td>
                    <td>{timeAgo(Math.floor(m.updated_at / 1000))}</td>
                  </tr>
                ))}
                {interchain.length === 0 && (
                  <tr>
                    <td colSpan={6} className="empty">
                      No interchain messages observed yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <div className="grid cols-3" style={{ marginTop: '0.9rem' }}>
        <Panel title="Genesis token">
          <dl className="detail">
            <dt>Symbol</dt>
            <dd>{network.token.symbol}</dd>
            <dt>Decimals</dt>
            <dd>{network.token.decimals}</dd>
            <dt>Max supply</dt>
            <dd>{toBleep(network.token.maxSupplyMicro)} {network.token.symbol}</dd>
            <dt>Circulating</dt>
            <dd>{toBleep(stats.snapshot?.circulating_supply)} {network.token.symbol}</dd>
          </dl>
        </Panel>
        <Panel title="Network performance">
          <dl className="detail">
            <dt>Avg block time</dt>
            <dd>{stats.avg_block_time_ms != null ? `${(stats.avg_block_time_ms / 1000).toFixed(2)} s` : '—'}</dd>
            <dt>Blocks / min</dt>
            <dd>{stats.snapshot?.blocks_per_min ?? '—'}</dd>
            <dt>Total staked</dt>
            <dd>{toBleep(stats.snapshot?.total_stake)} {network.token.symbol}</dd>
            <dt>Accounts</dt>
            <dd>{fmtNum(stats.total_accounts)}</dd>
          </dl>
        </Panel>
        <Panel title="Indexer health">
          <dl className="detail">
            {network.indexers.map((ix) => (
              <div key={ix.name} style={{ display: 'contents' }}>
                <dt>{ix.name}</dt>
                <dd>
                  {ix.last_error ? (
                    <span className="badge bad">failing</span>
                  ) : (
                    <span className="badge ok">ok</span>
                  )}{' '}
                  <span style={{ color: 'var(--faint)', fontSize: '0.8rem' }}>
                    {ix.last_success_at ? timeAgo(Math.floor(ix.last_success_at / 1000)) : 'never'}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
    </>
  );
}
