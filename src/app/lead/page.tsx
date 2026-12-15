'use client';

import { useState, type FormEvent } from 'react';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';
import { FollowUps } from '@/components/FollowUps';
import { Stat, plural } from '@/components/ui';
import { classifyError } from '@/lib/errors';
import { useDesk } from '@/lib/offline/use-desk';
import { closeService, openService, type CloseSummary } from '@/lib/supabase/api';
import type { ServiceType } from '@/lib/types';

export default function LeadPage() {
  return (
    <AppShell roles={['sub_leader', 'team_leader', 'admin']}>
      <Lead />
    </AppShell>
  );
}

function Lead() {
  const { client, profile } = useAuth();
  const canRun = profile!.app_role !== 'sub_leader';
  const [bump, setBump] = useState(0);

  return (
    <div className="space-y-6 px-3 pb-24 pt-3">
      {canRun && <ServiceControl onChanged={() => setBump((n) => n + 1)} />}
      <section aria-labelledby="fu">
        <h2 id="fu" className="mb-2 text-xl font-bold">Follow-ups</h2>
        {profile!.app_role === 'sub_leader' && <p className="mb-2 text-sm text-slate-600">Showing your sub-department only.</p>}
        <FollowUps client={client!} refreshKey={bump} />
      </section>
    </div>
  );
}

function ServiceControl({ onChanged }: { onChanged: () => void }) {
  const { client } = useAuth();
  const d = useDesk(client!);
  const [type, setType] = useState<ServiceType>(() => (new Date().getDay() === 4 ? 'thursday' : new Date().getDay() === 0 ? 'sunday' : 'event'));
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState('');
  const [finalCount, setFinalCount] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [summary, setSummary] = useState<CloseSummary | null>(null);

  if (!d.loaded) return <p className="text-slate-500">Loading…</p>;

  const inNow = d.checkins.filter((c) => !c.checked_out_at).length;
  const out = d.checkins.length - inNow;
  const tagsOut = d.checkins.reduce((n, c) => n + (c.tags_taken - c.tags_returned), 0);

  async function open(e: FormEvent) {
    e.preventDefault();
    const n = Number(tags);
    if (!Number.isInteger(n) || n < 0 || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await openService(client!, type, n, title.trim() || undefined);
      setSummary(null);
      setTitle('');
      setTags('');
      await d.sync();
      onChanged();
    } catch (x) { setErr(classifyError(x).message); } finally { setBusy(false); }
  }

  async function close() {
    if (!d.service || busy) return;
    const n = finalCount === '' ? null : Number(finalCount);
    if (n !== null && (!Number.isInteger(n) || n < 0)) { setErr('Enter a whole number of tags, or leave it empty.'); return; }
    setBusy(true);
    setErr(null);
    try {
      setSummary(await closeService(client!, d.service.id, n));
      setConfirming(false);
      setFinalCount('');
      await d.sync();
      onChanged();
    } catch (x) { setErr(classifyError(x).message); } finally { setBusy(false); }
  }

  const input = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-lg outline-none focus:border-amber-500';

  return (
    <section aria-labelledby="svc" className="space-y-3">
      <h2 id="svc" className="text-xl font-bold">Service</h2>

      {summary && (
        <div role="status" className="rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="font-bold text-emerald-900">Service closed</p>
          <ul className="mt-1 text-sm text-emerald-900">
            <li>{plural(summary.no_signout, 'minister')} did not sign out</li>
            <li>{plural(summary.tag_outstanding, 'minister')} signed out without all tags</li>
            <li>{plural(summary.tags_outstanding_total, 'tag')} still out in total</li>
            {summary.final_count && <li>Final count: {summary.final_count.tags_at_desk} at the desk (expected {summary.final_count.expected_at_desk}){summary.final_count.flagged ? ', which is off by more than allowed' : ''}</li>}
          </ul>
          <p className="mt-2 text-sm text-emerald-900">Follow-ups are listed below.</p>
        </div>
      )}

      {d.service ? (
        <div className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <p className="font-semibold">{d.service.title ?? 'Service'} · {d.service.service_date} <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">OPEN</span></p>
          <div className="flex gap-2">
            <Stat label="In now" value={inNow} tone={inNow > 0 ? 'warn' : 'default'} />
            <Stat label="Signed out" value={out} />
            <Stat label="Tags out" value={tagsOut} tone={tagsOut > 0 ? 'warn' : 'default'} />
          </div>

          {!confirming ? (
            <button onClick={() => { setConfirming(true); setErr(null); }} className="w-full rounded-2xl bg-slate-900 px-4 py-4 text-lg font-bold text-white active:bg-slate-700">Close service…</button>
          ) : (
            <div className="space-y-3 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
              <p className="font-semibold text-amber-900">Close this service?</p>
              <ul className="list-disc pl-5 text-sm text-amber-900">
                <li>Every desk phone should show <strong>“all saved”</strong>. Phones that sync after the close are refused.</li>
                {inNow > 0 && <li><strong>{plural(inNow, 'minister')}</strong> still checked in will be flagged as “did not sign out”.</li>}
                <li>Closing opens a follow-up for each person who did not sign out or keep a tag.</li>
              </ul>
              <label className="block text-sm font-medium text-amber-900">
                Final tags counted at the desk (optional)
                <input inputMode="numeric" pattern="[0-9]*" value={finalCount} onChange={(e) => setFinalCount(e.target.value.replace(/\D/g, '').slice(0, 4))} className={input} />
              </label>
              {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">{err}</p>}
              <div className="flex gap-2">
                <button onClick={() => setConfirming(false)} className="flex-1 rounded-xl bg-white px-4 py-3 font-semibold ring-1 ring-slate-300 active:bg-slate-50">Not yet</button>
                <button onClick={close} disabled={busy || !d.online} className="flex-1 rounded-xl bg-red-600 px-4 py-3 font-bold text-white active:bg-red-700 disabled:opacity-60">{busy ? 'Closing…' : d.online ? 'Close service' : 'Needs internet'}</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={open} className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <p className="text-slate-600">No service is open. Open one before check-in starts.</p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Service type">
            {(['sunday', 'thursday', 'event'] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
                className={`rounded-xl px-3 py-3 font-semibold capitalize ${type === t ? 'bg-slate-900 text-white' : 'bg-white ring-1 ring-slate-300'}`}>{t}</button>
            ))}
          </div>
          {type === 'event' && (
            <label className="block text-sm font-medium text-slate-700">Event name<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={input} /></label>
          )}
          <label className="block text-sm font-medium text-slate-700">
            Tags in the box before check-in starts
            <input required inputMode="numeric" pattern="[0-9]*" value={tags} onChange={(e) => setTags(e.target.value.replace(/\D/g, '').slice(0, 4))} className={input} />
          </label>
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">{err}</p>}
          <button type="submit" disabled={busy || tags === '' || !d.online} className="w-full rounded-2xl bg-emerald-600 px-4 py-4 text-lg font-bold text-white active:bg-emerald-700 disabled:bg-slate-300">
            {busy ? 'Opening…' : d.online ? 'Open service' : 'Needs internet'}
          </button>
        </form>
      )}
    </section>
  );
}
