'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';
import { Sheet, Stat, Stepper, plural, timeOf } from '@/components/ui';
import { classifyError } from '@/lib/errors';
import { useDesk } from '@/lib/offline/use-desk';
import type { TagCountResult } from '@/lib/supabase/api';
import type { CheckinRec, Minister, RoleInfo } from '@/lib/types';

type Tab = 'in' | 'now' | 'tags';
type Desk = ReturnType<typeof useDesk>;

export default function DeskPage() {
  return (
    <AppShell roles={['desk', 'team_leader', 'admin']}>
      <DeskScreen />
    </AppShell>
  );
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const matches = (name: string, q: string) => {
  const hay = norm(name);
  return q.split(' ').every((t) => hay.includes(t));
};

function DeskScreen() {
  const { client } = useAuth();
  const d = useDesk(client!);
  const [tab, setTab] = useState<Tab>('in');
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const byMinister = useMemo(() => new Map(d.checkins.map((c) => [c.minister_id, c])), [d.checkins]);
  const names = useMemo(() => new Map(d.ministers.map((m) => [m.id, m.full_name])), [d.ministers]);
  const nameOf = (id: string) => names.get(id) ?? 'Unknown minister';

  const inNow = d.checkins.filter((c) => !c.checked_out_at);
  const signedOut = d.checkins.filter((c) => c.checked_out_at);
  const tagsOut = d.checkins.reduce((n, c) => n + (c.tags_taken - c.tags_returned), 0);

  if (!d.loaded) return <p className="p-6 text-center text-slate-600">Loading…</p>;

  return (
    <div className="pb-24">
      <StatusBar d={d} onSignInAgain={() => void client!.auth.signOut({ scope: 'local' })} />

      {d.refused.length > 0 && (
        <section className="mx-3 mt-3 space-y-2 rounded-2xl bg-red-50 p-3 ring-1 ring-red-200" aria-label="Changes that were not recorded">
          <p className="font-semibold text-red-900">Not recorded: write these on paper</p>
          {d.refused.map((op) => (
            <div key={op.seq} className="flex items-center justify-between gap-3 text-sm text-red-900">
              <span>
                <strong>{nameOf(op.minister_id)}</strong> ({op.kind === 'check_in' ? 'check-in' : 'sign-out'}): {op.error}
              </span>
              <button onClick={() => void d.dismiss(op)} className="shrink-0 rounded-lg bg-white px-3 py-2 font-medium ring-1 ring-red-300 active:bg-red-100">Dismiss</button>
            </div>
          ))}
        </section>
      )}

      {!d.service ? (
        <div className="m-3 rounded-2xl bg-white p-6 text-center ring-1 ring-slate-200">
          <p className="text-lg font-semibold">No service is open</p>
          <p className="mt-1 text-slate-600">A team leader opens the service before check-in starts.</p>
          {d.ministers.length > 0 && <p className="mt-3 text-sm text-slate-500">Roster saved on this phone: {d.ministers.length} ministers.</p>}
          <button onClick={() => void d.sync()} className="mt-4 rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white active:bg-slate-700">Check again</button>
        </div>
      ) : (
        <>
          <div className="mx-3 mt-3">
            <p className="text-sm font-medium text-slate-600">{d.service.title ?? 'Service'} · {d.service.service_date}</p>
            <div className="mt-2 flex gap-2">
              <Stat label="In now" value={inNow.length} />
              <Stat label="Signed out" value={signedOut.length} />
              <Stat label="Tags out" value={tagsOut} tone={tagsOut > 0 ? 'warn' : 'default'} />
            </div>
          </div>

          <div role="tablist" aria-label="Desk" className="sticky top-[56px] z-10 mx-3 mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-slate-200 p-1">
            {([['in', 'Check in'], ['now', `In now (${inNow.length})`], ['tags', 'Tag count']] as const).map(([id, label]) => (
              <button
                key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`rounded-xl px-2 py-3 text-base font-semibold ${tab === id ? 'bg-white shadow-sm' : 'text-slate-600 active:bg-slate-100'}`}
              >{label}</button>
            ))}
          </div>

          <div className="mx-3 mt-3">
            {tab === 'in' && <CheckInTab d={d} byMinister={byMinister} onDone={say} />}
            {tab === 'now' && <NowTab d={d} nameOf={nameOf} inNow={inNow} signedOut={signedOut} onDone={say} />}
            {tab === 'tags' && <TagTab d={d} />}
          </div>
        </>
      )}

      {toast && (
        <div role="status" className="pb-safe fixed inset-x-0 bottom-0 z-50 flex justify-center px-4">
          <p className="rounded-2xl bg-slate-900 px-5 py-3 text-base font-medium text-white shadow-lg">{toast}</p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ status */

function StatusBar({ d, onSignInAgain }: { d: Desk; onSignInAgain: () => void }) {
  const waiting = d.unsent.length;
  let tone = 'bg-emerald-50 text-emerald-900 ring-emerald-200';
  let text = 'Online · all saved';
  if (!d.online) { tone = 'bg-amber-50 text-amber-900 ring-amber-300'; text = waiting ? `Offline · ${plural(waiting, 'change')} saved on this phone` : 'Offline · changes will be saved on this phone'; }
  else if (waiting) { tone = 'bg-sky-50 text-sky-900 ring-sky-200'; text = `Sending ${plural(waiting, 'change')}…`; }

  return (
    <div className="mx-3 mt-3 space-y-2">
      <div className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-medium ring-1 ${tone}`} role="status">
        <span>{text}</span>
        <button onClick={() => void d.sync()} disabled={d.syncing} className="shrink-0 whitespace-nowrap rounded-lg bg-white/70 px-3 py-1.5 text-xs font-semibold active:bg-white disabled:opacity-50">
          {d.syncing ? 'Syncing…' : 'Sync now'}
        </button>
      </div>
      {d.needsLogin && (
        <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">
          Your sign-in expired. Nothing is lost: {plural(waiting, 'change')} stay on this phone.{' '}
          <button onClick={onSignInAgain} className="font-semibold underline">Sign in again</button>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- check in */

function CheckInTab({ d, byMinister, onDone }: { d: Desk; byMinister: Map<string, CheckinRec>; onDone: (m: string) => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Minister | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const nq = norm(q);

  const available = useMemo(
    () => d.ministers.filter((m) => !byMinister.has(m.id) && (!nq || matches(m.full_name, nq))),
    [d.ministers, byMinister, nq],
  );
  const alreadyIn = useMemo(
    () => (nq ? d.ministers.filter((m) => byMinister.has(m.id) && matches(m.full_name, nq)) : []),
    [d.ministers, byMinister, nq],
  );

  if (d.ministers.length === 0) {
    return <p className="rounded-2xl bg-white p-6 text-center text-slate-600 ring-1 ring-slate-200">No roster on this phone yet. Connect to the internet once so it can download.</p>;
  }

  const shown = available.slice(0, 60);

  return (
    <div>
      <input
        ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)}
        placeholder="Search name…" aria-label="Search ministers" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-4 text-lg outline-none focus:border-amber-500"
      />
      <ul className="mt-3 divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
        {shown.map((m) => (
          <li key={m.id}>
            <button onClick={() => setPicked(m)} className="flex w-full items-center justify-between px-4 py-4 text-left text-lg active:bg-slate-50">
              <span className="font-medium">{m.full_name}</span>
              <span className="text-2xl text-slate-300" aria-hidden>›</span>
            </button>
          </li>
        ))}
        {alreadyIn.map((m) => (
          <li key={m.id} className="flex items-center justify-between bg-slate-50 px-4 py-4 text-lg text-slate-500">
            <span>{m.full_name}</span>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-800">Already in</span>
          </li>
        ))}
        {shown.length === 0 && alreadyIn.length === 0 && (
          <li className="px-4 py-6 text-center text-slate-500">{nq ? 'No one found with that name.' : 'Everyone is checked in.'}</li>
        )}
      </ul>
      {available.length > shown.length && <p className="mt-2 text-center text-sm text-slate-500">Showing {shown.length} of {available.length}. Keep typing to narrow it down.</p>}

      {picked && (
        <CheckInSheet
          minister={picked} roles={d.roles} usual={d.usual[picked.id] ?? []}
          onClose={() => setPicked(null)}
          onConfirm={async (roleIds, tags) => {
            await d.checkIn(picked.id, roleIds, tags);
            setPicked(null);
            setQ('');
            onDone(`${picked.full_name} checked in${tags ? ` · ${plural(tags, 'tag')}` : ''}`);
            input.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function CheckInSheet({ minister, roles, usual, onClose, onConfirm }: {
  minister: Minister; roles: RoleInfo[]; usual: string[]; onClose: () => void;
  onConfirm: (roleIds: string[], tags: number) => Promise<void>;
}) {
  const [chosen, setChosen] = useState<Set<string>>(new Set(usual));
  const [tags, setTags] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const groups = useMemo(() => {
    const g = new Map<string, RoleInfo[]>();
    for (const r of roles) (g.get(r.sub_department) ?? g.set(r.sub_department, []).get(r.sub_department)!).push(r);
    return [...g.entries()];
  }, [roles]);

  const toggle = (id: string) => setChosen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function go() {
    if (busy || chosen.size === 0) return;
    setBusy(true);
    try { await onConfirm([...chosen], tags); }
    catch (e) { setErr(classifyError(e).message); setBusy(false); }
  }

  return (
    <Sheet title={minister.full_name} onClose={onClose}>
      <p className="mb-2 text-sm font-semibold text-slate-600">Roles today {usual.length > 0 && <span className="font-normal">(usual roles are pre-selected)</span>}</p>
      <div className="space-y-3">
        {groups.map(([dept, list]) => (
          <div key={dept}>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">{dept}</p>
            <div className="flex flex-wrap gap-2">
              {list.map((r) => {
                const on = chosen.has(r.id);
                return (
                  <button
                    key={r.id} type="button" aria-pressed={on} onClick={() => toggle(r.id)}
                    className={`rounded-full px-4 py-3 text-base font-semibold ring-1 ${on ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-300 active:bg-slate-100'}`}
                  >{on ? '✓ ' : ''}{r.name}</button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <p className="mb-2 mt-6 text-sm font-semibold text-slate-600">Tags taken</p>
      <Stepper value={tags} onChange={setTags} label="tags" />

      {err && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">{err}</p>}
      <button
        onClick={go} disabled={busy || chosen.size === 0}
        className="mt-6 w-full rounded-2xl bg-emerald-600 px-4 py-4 text-xl font-bold text-white active:bg-emerald-700 disabled:bg-slate-300"
      >{chosen.size === 0 ? 'Pick at least one role' : busy ? 'Saving…' : 'Check in'}</button>
    </Sheet>
  );
}

/* ----------------------------------------------------------------- in now */

function NowTab({ d, inNow, signedOut, nameOf, onDone }: {
  d: Desk; inNow: CheckinRec[]; signedOut: CheckinRec[]; nameOf: (id: string) => string; onDone: (m: string) => void;
}) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<CheckinRec | null>(null);
  const [showOut, setShowOut] = useState(false);
  const nq = norm(q);
  const roleName = useMemo(() => new Map(d.roles.map((r) => [r.id, r.name])), [d.roles]);

  const list = (showOut ? signedOut : inNow)
    .filter((c) => !nq || matches(nameOf(c.minister_id), nq))
    .sort((a, b) => nameOf(a.minister_id).localeCompare(nameOf(b.minister_id)));

  return (
    <div>
      <input
        type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name…" aria-label="Search checked-in ministers"
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-4 text-lg outline-none focus:border-amber-500"
      />
      <div className="mt-2 flex gap-2 text-sm">
        <button onClick={() => setShowOut(false)} className={`rounded-full px-4 py-2 font-semibold ${!showOut ? 'bg-slate-900 text-white' : 'bg-white ring-1 ring-slate-300'}`}>Still in ({inNow.length})</button>
        <button onClick={() => setShowOut(true)} className={`rounded-full px-4 py-2 font-semibold ${showOut ? 'bg-slate-900 text-white' : 'bg-white ring-1 ring-slate-300'}`}>Signed out ({signedOut.length})</button>
      </div>

      <ul className="mt-3 divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
        {list.map((c) => {
          const short = c.tags_taken - c.tags_returned;
          const row = (
            <>
              <span className="min-w-0">
                <span className="block truncate text-lg font-medium">{nameOf(c.minister_id)}</span>
                <span className="block truncate text-sm text-slate-500">
                  In {timeOf(c.checked_in_at)}{c.checked_out_at ? ` · out ${timeOf(c.checked_out_at)}` : ''} · {plural(c.tags_taken, 'tag')}
                  {c.role_ids.length > 0 && ` · ${c.role_ids.map((r) => roleName.get(r) ?? '').filter(Boolean).join(', ')}`}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {c.pending && <span className="rounded-full bg-sky-100 px-2 py-1 text-xs font-semibold text-sky-800">Sending</span>}
                {c.checked_out_at && short > 0 && <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">{short} tag{short > 1 ? 's' : ''} not back</span>}
              </span>
            </>
          );
          return (
            <li key={c.id}>
              {c.checked_out_at ? (
                <div className="flex items-center justify-between gap-2 px-4 py-4">{row}</div>
              ) : (
                <button onClick={() => setPicked(c)} className="flex w-full items-center justify-between gap-2 px-4 py-4 text-left active:bg-slate-50">{row}</button>
              )}
            </li>
          );
        })}
        {list.length === 0 && <li className="px-4 py-6 text-center text-slate-500">{nq ? 'No one found.' : showOut ? 'No one has signed out yet.' : 'No one is checked in.'}</li>}
      </ul>

      {picked && (
        <CheckOutSheet
          rec={picked} name={nameOf(picked.minister_id)} onClose={() => setPicked(null)}
          onConfirm={async (returned) => {
            await d.checkOut(picked, returned);
            setPicked(null);
            setQ('');
            const short = picked.tags_taken - returned;
            onDone(short > 0 ? `${nameOf(picked.minister_id)} signed out · ${plural(short, 'tag')} not returned` : `${nameOf(picked.minister_id)} signed out`);
          }}
        />
      )}
    </div>
  );
}

function CheckOutSheet({ rec, name, onClose, onConfirm }: {
  rec: CheckinRec; name: string; onClose: () => void; onConfirm: (returned: number) => Promise<void>;
}) {
  const [returned, setReturned] = useState(rec.tags_taken);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const short = rec.tags_taken - returned;

  async function go() {
    if (busy) return;
    setBusy(true);
    try { await onConfirm(returned); } catch (e) { setErr(classifyError(e).message); setBusy(false); }
  }

  return (
    <Sheet title={`Sign out ${name}`} onClose={onClose}>
      <p className="text-slate-600">Checked in at {timeOf(rec.checked_in_at)} and took <strong>{plural(rec.tags_taken, 'tag')}</strong>.</p>
      {rec.tags_taken > 0 ? (
        <>
          <p className="mb-2 mt-5 text-sm font-semibold text-slate-600">Tags handed back</p>
          <Stepper value={returned} onChange={setReturned} max={rec.tags_taken} label="tags returned" />
        </>
      ) : (
        <p className="mt-4 text-slate-500">No tags to return.</p>
      )}
      {short > 0 && (
        <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          {plural(short, 'tag')} not returned. This will show up for follow-up when the service closes.
        </p>
      )}
      {err && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">{err}</p>}
      <button onClick={go} disabled={busy} className="mt-6 w-full rounded-2xl bg-slate-900 px-4 py-4 text-xl font-bold text-white active:bg-slate-700 disabled:opacity-60">
        {busy ? 'Saving…' : short > 0 ? `Sign out, ${short} not back` : 'Sign out'}
      </button>
    </Sheet>
  );
}

/* --------------------------------------------------------------- tag count */

function TagTab({ d }: { d: Desk }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TagCountResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const counted = value === '' ? NaN : Number(value);

  useEffect(() => { setResult(null); }, [d.expected]);

  async function submit() {
    if (busy || !Number.isInteger(counted) || counted < 0) return;
    setBusy(true);
    setErr(null);
    try { setResult(await d.countTags(counted)); }
    catch (e) {
      const ce = classifyError(e);
      setErr(ce.kind === 'network' ? 'No connection. A tag count needs the internet, so try again when it is back.' : ce.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white p-5 text-center ring-1 ring-slate-200">
        <p className="text-sm font-medium text-slate-500">Tags that should be at the desk now</p>
        <p className="mt-1 text-6xl font-bold tabular-nums">{d.expected}</p>
        <p className="mt-1 text-sm text-slate-500">Started with {d.service?.initial_tag_count} · {plural(d.service!.initial_tag_count - d.expected, 'tag')} out</p>
      </div>

      <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200">
        <label className="block text-sm font-semibold text-slate-600" htmlFor="counted">Tags you counted at the desk</label>
        <input
          id="counted" inputMode="numeric" pattern="[0-9]*" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
          className="mt-2 w-full rounded-2xl border border-slate-300 px-4 py-4 text-center text-3xl font-bold outline-none focus:border-amber-500"
        />
        <p className="mt-2 text-sm text-slate-500">Count while no one is mid check-in, so the numbers line up.</p>
        {err && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">{err}</p>}
        <button
          onClick={submit} disabled={busy || !Number.isInteger(counted) || !d.online}
          className="mt-4 w-full rounded-2xl bg-slate-900 px-4 py-4 text-xl font-bold text-white active:bg-slate-700 disabled:bg-slate-300"
        >{busy ? 'Checking…' : d.online ? 'Record count' : 'Needs internet'}</button>
      </div>

      {result && (
        <div role="status" className={`rounded-2xl p-5 ring-1 ${result.flagged ? 'bg-amber-50 ring-amber-300' : 'bg-emerald-50 ring-emerald-200'}`}>
          {result.deviation === 0 ? (
            <p className="text-lg font-bold text-emerald-900">Matches. All tags accounted for.</p>
          ) : result.flagged ? (
            <>
              <p className="text-lg font-bold text-amber-900">{plural(Math.abs(result.deviation), 'tag')} {result.deviation > 0 ? 'missing' : 'extra'}</p>
              <p className="mt-1 text-sm text-amber-900">More than the allowed {result.threshold}. A team leader has been flagged to follow up. Counted {result.tags_at_desk}, expected {result.expected_at_desk}.</p>
            </>
          ) : (
            <p className="text-lg font-bold text-emerald-900">Off by {Math.abs(result.deviation)}, within the allowed {result.threshold}. Counted {result.tags_at_desk}, expected {result.expected_at_desk}.</p>
          )}
        </div>
      )}
    </div>
  );
}
