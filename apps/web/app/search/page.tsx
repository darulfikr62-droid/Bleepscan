'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Panel, Loading, ErrorBox } from '@/components/ui';
import { api } from '@/lib/api';

interface SearchResult {
  query: string;
  type: string;
  found: boolean;
  target?: string;
}

function SearchInner() {
  const params = useSearchParams();
  const q = params.get('q') ?? '';
  const [response, setResponse] = useState<{ query: string; result?: SearchResult; error?: string } | null>(null);
  const current = response?.query === q ? response : null;
  const result = current?.result;
  const error = current?.error;

  useEffect(() => {
    setResponse(null);
    if (!q) return;
    let alive = true;
    api<SearchResult>(`/search?q=${encodeURIComponent(q)}`)
      .then((res) => alive && setResponse({ query: q, result: res }))
      .catch((err) => alive && setResponse({ query: q, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      alive = false;
    };
  }, [q]);

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Search</div>
        <h1>Results for “{q}”</h1>
        <p>Global search across transactions, blocks, addresses, interchain ids and contract activity.</p>
      </div>

      {error && <ErrorBox message={error} />}
      {!q && <Panel title="Search the explorer">Enter a hash, height, address, or intent ID in the search box above.</Panel>}
      {q && !result && !error && <Loading label="Searching…" />}

      {result && (
        <Panel title={result.found ? `Found: ${result.type}` : 'Not found'}>
          {result.found && result.target ? (
            <div>
              <p style={{ marginTop: 0 }}>
                Matched as <span className="badge accent">{result.type}</span>
              </p>
              <Link href={result.target} className="btn primary">
                Open {result.target.startsWith('/blocks') ? 'block' : result.target.startsWith('/transactions') ? 'transaction' : result.target.startsWith('/interchain') ? 'interchain message' : 'address'} →
              </Link>
            </div>
          ) : (
            <div className="empty">
              Nothing indexed matches “{q}”. Check the format: 64-char hashes, integer heights, `BLEEP1…` addresses,
              `0x…` Ethereum addresses, or interchain message ids.
            </div>
          )}
        </Panel>
      )}
    </>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<Loading />}>
      <SearchInner />
    </Suspense>
  );
}
