'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Panel, Loading, ErrorBox, Stat } from '@/components/ui';
import { api, ApiError, fmtNum, type FaucetDrip, type FaucetStatus, type NetworkInfo } from '@/lib/api';

const ADDR_RE = /^BLEEP1[0-9a-fA-F]{40}$/;

function randomAddress(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `BLEEP1${hex}`;
}

function fmtCooldown(secs: number): string {
  if (secs <= 0) return 'none';
  if (secs % 86400 === 0) return `${secs / 86400} h`;
  if (secs >= 3600) return `${Math.round((secs / 3600) * 10) / 10} h`;
  return `${Math.round(secs / 60)} min`;
}

export default function FaucetPage() {
  const [status, setStatus] = useState<FaucetStatus | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FaucetDrip | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<FaucetStatus>('/faucet/status')
      .then((s) => setStatus(s))
      .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)));
    api<NetworkInfo>('/network')
      .then((n) => setMode(n.upstream.bleep))
      .catch(() => setMode(null));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const trimmed = address.trim();
  const valid = ADDR_RE.test(trimmed);

  async function onDrip(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await api<FaucetDrip>(`/faucet/${trimmed}`, { method: 'POST' });
      setResult(res);
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <ErrorBox message={`Faucet status unavailable: ${loadError}`} />;
  if (!status) return <Loading label="Loading faucet…" />;

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Testnet faucet</div>
        <h1>BLEEP faucet</h1>
        <p>
          Request test BLEEP for the BLEEP Genesis Testnet. This UI calls the explorer&apos;s{' '}
          <span className="mono">/api/faucet</span>, which passes straight through to the BLEEP node&apos;s own{' '}
          <span className="mono">POST /faucet/&#123;address&#125;</span> — same rules, same limits, same responses.
        </p>
      </div>

      <div className="grid cols-4" style={{ marginBottom: '0.9rem' }}>
        <Stat label="Per request" value={`${status.drip_amount_bleep} BLEEP`} note="testnet tokens" accent />
        <Stat label="Faucet treasury" value={fmtNum(status.balance_bleep)} note="BLEEP remaining" />
        <Stat label="Cooldown" value={fmtCooldown(status.cooldown_secs)} note="per address + per IP" />
        <Stat label="Drips served" value={fmtNum(status.total_drips)} note="active window" />
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)', gap: '0.9rem' }}>
        <Panel
          title="Request test BLEEP"
          hint={mode ? (mode === 'live' ? 'live BLEEP node' : 'local simulator') : undefined}
        >
          <form onSubmit={onDrip} style={{ display: 'grid', gap: '0.7rem' }}>
            <label htmlFor="faucet-addr" style={{ display: 'grid', gap: '0.3rem' }}>
              <span className="eyebrow">Recipient address (BLEEP1 + 40 hex)</span>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  id="faucet-addr"
                  className="mono"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="BLEEP1…"
                  spellCheck={false}
                  autoComplete="off"
                  style={{ flex: 1, minWidth: 0 }}
                />
                <button type="button" className="btn" onClick={() => setAddress(randomAddress())}>
                  Generate
                </button>
              </div>
            </label>

            {trimmed && !valid && (
              <div className="err">Not a valid BLEEP address — expected BLEEP1 followed by exactly 40 hex characters.</div>
            )}
            {valid && <div className="notice">Address looks valid — ready to receive {status.drip_amount_bleep} BLEEP.</div>}

            <div>
              <button className="btn" type="submit" disabled={!valid || busy}>
                {busy ? 'Requesting…' : `Request ${status.drip_amount_bleep} BLEEP`}
              </button>
            </div>
          </form>

          {error && (
            <div style={{ marginTop: '0.8rem' }}>
              <ErrorBox message={error} />
            </div>
          )}

          {result && (
            <div style={{ marginTop: '0.8rem' }} className="notice">
              <strong>Success.</strong> {result.message}
              <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.8rem', flexWrap: 'wrap' }}>
                <Link className="btn" href={`/address/${result.address}`}>
                  View address in explorer
                </Link>
                <span className="mono" style={{ alignSelf: 'center' }}>
                  +{fmtNum(result.amount_micro / 1e8)} BLEEP · {fmtNum(result.amount_micro)} microBLEEP
                </span>
              </div>
            </div>
          )}
        </Panel>

        <Panel title="How it works" hint="BLEEP-v1 parity">
          <dl className="detail">
            <dt>Route</dt>
            <dd className="mono">POST /api/faucet/&#123;address&#125; → node /faucet/&#123;address&#125;</dd>
            <dt>Status</dt>
            <dd className="mono">GET /api/faucet/status → node /faucet/status</dd>
            <dt>Rules</dt>
            <dd>
              One drip per address and per IP every {fmtCooldown(status.cooldown_secs)} — enforced by the node, relayed
              verbatim (429 includes the exact wait time).
            </dd>
            <dt>Treasury</dt>
            <dd>{fmtNum(status.balance_bleep)} BLEEP remaining of the testnet faucet supply.</dd>
            <dt>Safety</dt>
            <dd>
              Faucet only — BLEEPSCAN never proxies transaction submission or validator/admin routes. Testnet values
              have no real-world worth.
            </dd>
            <dt>Upstream</dt>
            <dd>
              <span className={`badge ${mode === 'live' ? 'ok' : 'info'}`}>
                {mode === 'live' ? 'live node' : mode === 'sim' ? 'simulator' : 'unknown'}
              </span>
            </dd>
          </dl>
        </Panel>
      </div>
    </>
  );
}
