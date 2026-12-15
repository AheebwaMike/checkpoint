'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';
import { classifyError } from '@/lib/errors';
import { Stepper, plural } from './ui';

type Row = {
  followup_id: string; reason: 'no_signout' | 'tag_outstanding' | 'tag_count_mismatch'; status: 'open' | 'contacted' | 'resolved';
  note: string | null; service_date: string; service_title: string | null; days_since_service: number;
  full_name: string | null; phone: string | null; phone_alt: string | null; village: string | null;
  tags_taken: number | null; tags_returned: number | null; tags_outstanding: number | null;
};

const REASON: Record<Row['reason'], string> = {
  no_signout: 'Did not sign out', tag_outstanding: 'Tag not returned', tag_count_mismatch: 'Tag count was off',
};

const digits = (p: string) => p.replace(/\D/g, '');

/** The accountability queue: who to call, why, and what happened. Sub-leaders only receive their own people (database rule). */
export function FollowUps({ client, refreshKey }: { client: SupabaseClient; refreshKey: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: err } = await client
      .from('v_followup_queue').select('*').neq('status', 'resolved')
      .order('service_date', { ascending: false }).order('full_name');
    if (err) { setError(classifyError(err).message); return; }
    setError(null);
    setRows((data ?? []) as Row[]);
  }, [client]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  if (error) return <p className="rounded-xl bg-red-50 p-3 text-sm text-red-900 ring-1 ring-red-200">Could not load follow-ups: {error}</p>;
  if (!rows) return <p className="text-slate-500">Loading follow-ups…</p>;
  if (rows.length === 0) return <p className="rounded-2xl bg-white p-5 text-center text-slate-600 ring-1 ring-slate-200">Nothing to follow up. 🎉</p>;

  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.followup_id} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold">{r.full_name ?? 'Whole service'}</p>
              <p className="text-sm text-slate-600">
                {REASON[r.reason]} · {r.service_title ?? 'Service'} {r.service_date}
                {r.days_since_service > 0 && ` (${plural(r.days_since_service, 'day')} ago)`}
              </p>
              {r.village && <p className="text-sm text-slate-500">{r.village}</p>}
            </div>
            <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${r.status === 'contacted' ? 'bg-sky-100 text-sky-800' : 'bg-amber-100 text-amber-900'}`}>
              {r.status === 'contacted' ? 'Contacted' : 'Open'}
            </span>
          </div>

          {r.note && <p className="mt-2 whitespace-pre-line rounded-lg bg-slate-50 p-2 text-sm text-slate-700">{r.note}</p>}

          <div className="mt-3 flex flex-wrap gap-2">
            {r.phone && <a href={`tel:${r.phone}`} className="rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white active:bg-slate-700">Call</a>}
            {r.phone && <a href={`https://wa.me/${digits(r.phone)}`} target="_blank" rel="noreferrer" className="rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white active:bg-emerald-700">WhatsApp</a>}
            {r.phone_alt && <a href={`tel:${r.phone_alt}`} className="rounded-xl bg-white px-4 py-3 text-sm font-semibold ring-1 ring-slate-300 active:bg-slate-50">Call 2nd number</a>}
            <button onClick={() => setOpenId(openId === r.followup_id ? null : r.followup_id)} className="rounded-xl bg-white px-4 py-3 text-sm font-semibold ring-1 ring-slate-300 active:bg-slate-50">
              {openId === r.followup_id ? 'Close' : 'Record outcome'}
            </button>
          </div>

          {openId === r.followup_id && (
            <Outcome client={client} row={r} onSaved={() => { setOpenId(null); void load(); }} />
          )}
        </li>
      ))}
    </ul>
  );
}

function Outcome({ client, row, onSaved }: { client: SupabaseClient; row: Row; onSaved: () => void }) {
  const owed = row.tags_outstanding ?? 0;
  const [status, setStatus] = useState<'contacted' | 'resolved'>('contacted');
  const [note, setNote] = useState('');
  const [back, setBack] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setErr(null);
    const { error } = await client.rpc('update_followup', {
      p_id: row.followup_id, p_status: status, p_note: note.trim() || null,
      p_tags_returned: back > 0 && row.tags_returned !== null ? row.tags_returned + back : null,
    });
    if (error) { setErr(classifyError(error).message); setBusy(false); return; }
    onSaved();
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-3">
      <div className="flex gap-2">
        {(['contacted', 'resolved'] as const).map((s) => (
          <button key={s} onClick={() => setStatus(s)} aria-pressed={status === s}
            className={`flex-1 rounded-xl px-3 py-3 text-sm font-semibold ${status === s ? 'bg-slate-900 text-white' : 'bg-white ring-1 ring-slate-300'}`}>
            {s === 'contacted' ? 'Contacted, still open' : 'Resolved'}
          </button>
        ))}
      </div>
      {owed > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-slate-600">Tags handed back now ({owed} outstanding)</p>
          <Stepper value={back} onChange={setBack} max={owed} label="tags handed back" />
        </div>
      )}
      <textarea
        value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} placeholder="What did they say? (optional)"
        className="w-full rounded-xl border border-slate-300 bg-white p-3 text-base outline-none focus:border-amber-500"
      />
      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">{err}</p>}
      <button onClick={save} disabled={busy} className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-base font-bold text-white active:bg-emerald-700 disabled:opacity-60">
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}
