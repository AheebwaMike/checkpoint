'use client';

import { useEffect, type ReactNode } from 'react';

/** Bottom sheet used for check-in and sign-out. Closes on backdrop tap or Escape. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/60 md:items-center md:p-6" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="pb-safe max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white px-5 pt-5 shadow-xl md:rounded-3xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-xl font-bold leading-tight">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="-mr-2 -mt-1 rounded-full p-2 text-2xl leading-none text-slate-500 active:bg-slate-100">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Big − / + control for tag counts. */
export function Stepper({ value, onChange, min = 0, max = 99, label }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; label: string;
}) {
  const btn = 'flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-3xl font-semibold text-slate-800 active:bg-slate-200 disabled:opacity-40';
  return (
    <div className="flex items-center gap-4" role="group" aria-label={label}>
      <button type="button" className={btn} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`Fewer ${label}`}>−</button>
      <output className="min-w-12 text-center text-4xl font-bold tabular-nums" aria-live="polite">{value}</output>
      <button type="button" className={btn} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`More ${label}`}>+</button>
    </div>
  );
}

export function Stat({ label, value, tone = 'default' }: { label: string; value: number | string; tone?: 'default' | 'warn' }) {
  return (
    <div className={`flex-1 rounded-2xl px-3 py-2 text-center ring-1 ${tone === 'warn' ? 'bg-amber-50 ring-amber-200' : 'bg-white ring-slate-200'}`}>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-xs font-medium text-slate-500">{label}</p>
    </div>
  );
}

export const timeOf = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }) : '';

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
