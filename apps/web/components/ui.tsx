'use client';

import Link from 'next/link';
import { ReactNode } from 'react';
import { short, statusClass } from '@/lib/api';

export function Stat({
  label,
  value,
  note,
  accent,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  accent?: boolean;
}) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`value${accent ? ' accent' : ''}`}>{value}</div>
      {note ? <div className="note">{note}</div> : null}
    </div>
  );
}

export function Panel({
  title,
  hint,
  action,
  children,
  flush,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {hint ? <span className="hint">{hint}</span> : action}
      </div>
      <div className={flush ? '' : 'panel-body'}>{children}</div>
    </section>
  );
}

export function HashLink({ href, value, size = 12 }: { href: string; value: string | null | undefined; size?: number }) {
  if (!value) return <span className="mono">—</span>;
  return (
    <Link href={href} className="mono" title={value}>
      {short(value, size)}
    </Link>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${statusClass(status)}`}>{status}</span>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="empty">{label}</div>;
}

export function ErrorBox({ message }: { message: string }) {
  return <div className="err">{message}</div>;
}

export function Pager({
  onNext,
  hasMore,
  label = 'Load more',
}: {
  onNext: () => void;
  hasMore: boolean;
  label?: string;
}) {
  if (!hasMore) return null;
  return (
    <div className="pager">
      <button className="btn" onClick={onNext}>
        {label}
      </button>
    </div>
  );
}
