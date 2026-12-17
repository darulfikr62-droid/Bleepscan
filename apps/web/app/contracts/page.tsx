'use client';

import { useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, Stat, HashLink } from '@/components/ui';
import { api, fmtNum } from '@/lib/api';

interface ContractInfo {
  contracts: {
    name: string;
    purpose: string;
    network: string;
    chain_id: number;
    address: string | null;
    source: string;
    events: string[];
  }[];
  observed: { address: string; event_count: number; last_block: number | null }[];
  note: string;
}

export default function ContractsPage() {
  const [data, setData] = useState<ContractInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<ContractInfo>('/contracts')
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading label="Loading contracts…" />;

  const totalEvents = data.observed.reduce((s, o) => s + o.event_count, 0);

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Smart contracts</div>
        <h1>Supported contracts</h1>
        <p>BLEEP Connect contracts observed by BLEEPSCAN on external networks.</p>
      </div>

      <div className="grid cols-3" style={{ marginBottom: '0.9rem' }}>
        <Stat label="Contracts tracked" value={data.contracts.length} note="configured + observed" accent />
        <Stat label="Events indexed" value={fmtNum(totalEvents)} note="Sepolia contract events" />
        <Stat label="Observed addresses" value={data.observed.length} note="seen in logs" />
      </div>

      {data.contracts.map((c) => (
        <div key={c.name} style={{ marginBottom: '0.9rem' }}>
          <Panel title={`${c.name} · ${c.network}`} hint={`chain id ${c.chain_id}`}>
            <dl className="detail">
              <dt>Purpose</dt>
              <dd>{c.purpose}</dd>
              <dt>Address</dt>
              <dd className="mono">{c.address ?? 'not yet observed'}</dd>
              <dt>Address source</dt>
              <dd>
                <span className={`badge ${c.source === 'configured' ? 'ok' : c.source === 'observed' ? 'info' : 'warn'}`}>
                  {c.source}
                </span>
              </dd>
              <dt>Events</dt>
              <dd>
                {c.events.map((ev) => (
                  <div key={ev} className="mono" style={{ fontSize: '0.8rem', marginBottom: '0.25rem' }}>
                    {ev}
                  </div>
                ))}
              </dd>
            </dl>
          </Panel>
        </div>
      ))}

      <Panel title="Observed event sources" flush>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Address</th>
                <th className="num">Events</th>
                <th className="num">Last block</th>
              </tr>
            </thead>
            <tbody>
              {data.observed.map((o) => (
                <tr key={o.address}>
                  <td className="mono">{o.address}</td>
                  <td className="num">{fmtNum(o.event_count)}</td>
                  <td className="num">{o.last_block != null ? `#${fmtNum(o.last_block)}` : '—'}</td>
                </tr>
              ))}
              {data.observed.length === 0 && (
                <tr>
                  <td colSpan={3} className="empty">
                    No contract events observed yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="notice" style={{ marginTop: '0.9rem' }}>
        {data.note}
      </div>
    </>
  );
}
