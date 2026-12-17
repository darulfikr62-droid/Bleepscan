'use client';

import { useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, HashLink, Stat } from '@/components/ui';
import { api, fmtNum, toBleep, type ValidatorRow } from '@/lib/api';

interface ValidatorRes {
  validators: ValidatorRow[];
  count: number;
  active_count: number;
  total_stake: string;
}

export default function ValidatorsPage() {
  const [data, setData] = useState<ValidatorRes | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<ValidatorRes>('/validators')
        .then((res) => alive && setData(res))
        .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)));
    void load();
    const poll = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, []);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading label="Loading validators…" />;

  const avgReputation =
    data.validators.length > 0
      ? Math.round(data.validators.reduce((s, v) => s + (v.reputation ?? 0), 0) / data.validators.length)
      : 0;

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Consensus</div>
        <h1>Validator dashboard</h1>
        <p>Active validator set from the node registry — participation, stake and reputation.</p>
      </div>

      <div className="grid cols-4" style={{ marginBottom: '0.9rem' }}>
        <Stat label="Validators" value={fmtNum(data.count)} note={`${fmtNum(data.active_count)} participating`} accent />
        <Stat label="Total staked" value={toBleep(data.total_stake)} note="BLEEP" />
        <Stat label="Avg reputation" value={avgReputation} note="registry reputation score" />
        <Stat label="Slashing events" value={fmtNum(data.validators.reduce((s, v) => s + Number(v.total_slashed ?? 0), 0))} note="lifetime, all validators" />
      </div>

      <Panel title="Active set" flush>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Validator</th>
                <th>Status</th>
                <th className="num">Stake (BLEEP)</th>
                <th className="num">Reputation</th>
                <th className="num">Joined epoch</th>
                <th className="num">Slashed</th>
                <th>Can participate</th>
              </tr>
            </thead>
            <tbody>
              {data.validators.map((v) => (
                <tr key={v.id}>
                  <td>
                    <HashLink href={`/address/${v.id}`} value={v.id} size={11} />
                  </td>
                  <td>
                    <span className={`badge ${v.status === 'Active' ? 'ok' : 'warn'}`}>{v.status}</span>
                  </td>
                  <td className="num">{toBleep(v.stake)}</td>
                  <td className="num">{v.reputation}</td>
                  <td className="num">{v.joined_epoch}</td>
                  <td className="num">{v.total_slashed}</td>
                  <td>
                    <span className={`badge ${v.can_participate === 1 ? 'ok' : 'bad'}`}>
                      {v.can_participate === 1 ? 'yes' : 'no'}
                    </span>
                  </td>
                </tr>
              ))}
              {data.validators.length === 0 && (
                <tr>
                  <td colSpan={7} className="empty">
                    No validators indexed yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
