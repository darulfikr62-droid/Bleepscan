'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, HashLink, StatusBadge } from '@/components/ui';
import { api, fmtTime, timeAgo, toBleep, type InterchainRow } from '@/lib/api';

interface ContractEvent {
  event_name: string;
  block_number: number;
  tx_hash: string;
  status: string | null;
  timestamp: number | null;
  params: string | null;
  contract: string;
}

interface Detail {
  message: InterchainRow & { failure_reason: string | null; raw_source: string | null; raw_dest: string | null };
  events: ContractEvent[];
}

const LIFECYCLE = ['submitted', 'pending', 'confirmed', 'verified', 'relayed', 'completed', 'failed', 'expired'];

export default function InterchainDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<Detail>(`/interchain/${id}`)
        .then((res) => alive && setData(res))
        .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    void load();
    const poll = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, [id]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading label="Loading interchain message…" />;

  const m = data.message;
  const currentIndex = LIFECYCLE.indexOf(m.status);

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Interchain message</div>
        <h1 className="mono" style={{ fontSize: '1rem', wordBreak: 'break-all' }}>
          {m.intent_id}
        </h1>
        <p>
          <Link href="/interchain">← all messages</Link> · direction <span className="mono">{m.direction ?? '—'}</span>
        </p>
      </div>

      <div className="grid cols-2">
        <Panel title="Lifecycle" hint={<StatusBadge status={m.status} />}>
          <ul className="timeline">
            {LIFECYCLE.slice(0, Math.max(currentIndex + 1, 1)).map((stage, i) => {
              const isCurrent = stage === m.status;
              const terminalBad = m.status === 'failed' || m.status === 'expired';
              const reached = i <= currentIndex;
              return (
                <li key={stage} style={{ opacity: reached ? 1 : 0.35 }}>
                  <div className="t-title" style={{ color: isCurrent ? 'var(--accent)' : undefined }}>
                    {stage}
                    {isCurrent ? ' ← current' : ''}
                  </div>
                  <div className="t-sub">
                    {stage === m.status && terminalBad && m.failure_reason ? m.failure_reason : describe(stage, m)}
                  </div>
                </li>
              );
            })}
          </ul>
          {m.failure_reason && (m.status === 'failed' || m.status === 'expired') ? (
            <div className="err" style={{ marginTop: '0.6rem' }}>
              {m.failure_reason}
            </div>
          ) : null}
        </Panel>

        <Panel title="Details" hint="both networks checked independently">
          <dl className="detail">
            <dt>Status</dt>
            <dd>
              <StatusBadge status={m.status} />
            </dd>
            <dt>Source network</dt>
            <dd className="mono">{m.source_network}</dd>
            <dt>Destination network</dt>
            <dd className="mono">{m.dest_network}</dd>
            <dt>Source state</dt>
            <dd className="mono">{m.source_status ?? 'not observed'}</dd>
            <dt>Destination state</dt>
            <dd className="mono">{m.dest_status ?? 'not observed'}</dd>
            <dt>Source tx</dt>
            <dd>
              {m.source_tx_hash ? (
                <HashLink href={`/transactions/${m.source_tx_hash}`} value={m.source_tx_hash} size={16} />
              ) : (
                '—'
              )}
            </dd>
            <dt>Destination tx</dt>
            <dd className="mono">{m.dest_tx_hash ?? '—'}</dd>
            <dt>Source block</dt>
            <dd>{m.source_block != null ? `#${m.source_block}` : '—'}</dd>
            <dt>Destination block</dt>
            <dd>{m.dest_block != null ? `#${m.dest_block}` : '—'}</dd>
            <dt>Sender</dt>
            <dd>
              {m.sender ? (
                <Link href={`/address/${m.sender}`} className="mono">
                  {m.sender}
                </Link>
              ) : (
                '—'
              )}
            </dd>
            <dt>Recipient</dt>
            <dd className="mono">{m.recipient ?? '—'}</dd>
            <dt>Amount</dt>
            <dd>{toBleep(m.amount)} BLEEP</dd>
            <dt>Created</dt>
            <dd>{m.created_at ? fmtTime(Math.floor(m.created_at / 1000)) : '—'}</dd>
            <dt>Completed</dt>
            <dd>{m.completed_at ? fmtTime(Math.floor(m.completed_at / 1000)) : 'not yet'}</dd>
            <dt>Last update</dt>
            <dd>{timeAgo(Math.floor(m.updated_at / 1000))}</dd>
          </dl>
        </Panel>
      </div>

      <div style={{ marginTop: '0.9rem' }}>
        <Panel title="Destination contract events" hint="Ethereum Sepolia" flush>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Block</th>
                  <th>Tx</th>
                  <th>Receipt</th>
                  <th>Parameters</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((e) => (
                  <tr key={`${e.tx_hash}-${e.block_number}`}>
                    <td>
                      <span className="badge info">{e.event_name}</span>
                    </td>
                    <td>#{e.block_number}</td>
                    <td className="mono" style={{ fontSize: '0.78rem' }}>
                      {e.tx_hash.slice(0, 16)}…
                    </td>
                    <td>
                      <span className={`badge ${e.status === 'success' ? 'ok' : e.status === 'failed' ? 'bad' : 'warn'}`}>
                        {e.status ?? 'unknown'}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: '0.75rem' }}>
                      {e.params ? formatParams(e.params) : '—'}
                    </td>
                  </tr>
                ))}
                {data.events.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty">
                      No destination events observed yet — destination not confirmed.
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

function describe(stage: string, m: InterchainRow): string {
  switch (stage) {
    case 'submitted':
      return `intent created on ${m.source_network} at ${m.created_at ? fmtTime(Math.floor(m.created_at / 1000)) : '—'}`;
    case 'pending':
      return 'escrow/auction/execution in progress on the source chain';
    case 'confirmed':
      return 'source execution confirmed';
    case 'verified':
      return 'proof stage reached on the source chain';
    case 'relayed':
      return 'destination transaction observed on Sepolia';
    case 'completed':
      return 'destination receipt verified independently — operation complete';
    case 'failed':
      return 'operation failed on one of the networks';
    case 'expired':
      return 'intent expired before completion';
    default:
      return '';
  }
}

function formatParams(raw: string): string {
  try {
    const p = JSON.parse(raw) as Record<string, unknown>;
    return Object.entries(p)
      .map(([k, v]) => `${k}=${String(v).slice(0, 24)}`)
      .join(' ');
  } catch {
    return raw.slice(0, 60);
  }
}
