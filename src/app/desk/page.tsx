'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';
import { Sheet, Stepper, plural, timeOf } from '@/components/ui';
import { classifyError } from '@/lib/errors';
import { useDesk } from '@/lib/offline/use-desk';
import type { TagCountResult } from '@/lib/supabase/api';
import type { CheckinRec, Minister, RoleInfo } from '@/lib/types';

type Desk = ReturnType<typeof useDesk>;

export default function DeskPage() {
  return (
    <AppShell roles={['desk', 'team_leader', 'admin']} wide>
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
  const { client, profile } = useAuth();
  const d = useDesk(client!);
  const [focusArrival, setFocusArrival] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [quickCheckout, setQuickCheckout] = useState<CheckinRec | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    if (d.loaded && d.service && window.matchMedia('(min-width: 1024px)').matches) {
      setFocusArrival((current) => current + 1);
    }
  }, [d.loaded, d.service]);

  const byMinister = useMemo(() => new Map(d.checkins.map((c) => [c.minister_id, c])), [d.checkins]);
  const names = useMemo(() => new Map(d.ministers.map((m) => [m.id, m.full_name])), [d.ministers]);
  const nameOf = (id: string) => names.get(id) ?? 'Unknown minister';

  const inNow = d.checkins.filter((c) => !c.checked_out_at);
  const signedOut = d.checkins.filter((c) => c.checked_out_at);
  const tagsOut = d.checkins.reduce((n, c) => n + (c.tags_taken - c.tags_returned), 0);
  const yetToArrive = Math.max(0, d.ministers.length - d.checkins.length);
  const recentSignedOut = signedOut
    .slice()
    .sort((a, b) => (b.checked_out_at ?? '').localeCompare(a.checked_out_at ?? ''))
    .slice(0, 3);

  if (!d.loaded) return <p className="p-6 text-center text-slate-600">Loading…</p>;

  return (
    <div className="px-4 pb-8 pt-6 sm:px-7 sm:pt-8">
      <section className="mb-5 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-[#77877e]">SECURITY NEXTGEN · SERVICE DESK</p>
          <h1 className="text-2xl font-bold tracking-tight text-[#1d3029] sm:text-[28px]">Good to see you, {profile!.display_name.trim().split(/\s+/)[0]}</h1>
          <p className="mt-1 text-sm text-[#79857e]">A clear view of who’s here and what needs attention.</p>
        </div>
        <button
          onClick={() => setFocusArrival((current) => current + 1)}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#153b32] px-4 text-sm font-bold text-white shadow-sm transition hover:bg-[#204e42]"
        >
          <PlusIcon />
          Check someone in
        </button>
      </section>

      <StatusBar d={d} onSignInAgain={() => void client!.auth.signOut({ scope: 'local' })} />

      {d.refused.length > 0 && (
        <section className="mt-4 space-y-2 rounded-xl bg-red-50 p-4 ring-1 ring-red-200" aria-label="Changes that were not recorded">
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
        <div className="mt-5 rounded-xl border border-[#e8ebe7] bg-white p-6 text-center shadow-[0_10px_35px_rgba(30,47,39,0.045)] sm:p-10">
          <p className="text-xl font-bold text-[#1d3029]">No service is open</p>
          <p className="mt-2 text-[#68756e]">A team leader opens the service before check-in starts.</p>
          {d.ministers.length > 0 && <p className="mt-3 text-sm text-[#78827d]">Roster saved on this device: {d.ministers.length} ministers.</p>}
          <button onClick={() => void d.sync()} className="mt-5 rounded-lg bg-[#153b32] px-5 py-3 font-semibold text-white transition hover:bg-[#204e42]">Check again</button>
        </div>
      ) : (
        <>
          <ServiceBanner service={d.service} />

          <section className="my-4 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4" aria-label="Service summary">
            <MetricCard label="CHECKED IN" value={d.checkins.length} context={`of ${d.ministers.length} on roster`} tone="green"><PeopleIcon /></MetricCard>
            <MetricCard label="CURRENTLY ON DUTY" value={inNow.length} context="at the checkpoint" tone="blue"><ClockIcon /></MetricCard>
            <MetricCard label="TAGS STILL OUT" value={tagsOut} context="to be returned" tone="amber"><TagIcon /></MetricCard>
            <MetricCard label="YET TO ARRIVE" value={yetToArrive} context="on this roster" tone="purple"><ArrivalIcon /></MetricCard>
          </section>

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(290px,0.85fr)] lg:gap-[15px]">
            <section className="min-w-0 overflow-hidden rounded-xl border border-[#e9ede8] bg-white shadow-[0_10px_35px_rgba(30,47,39,0.045)]" aria-labelledby="duty-title">
              <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-5 sm:px-5">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 id="duty-title" className="text-base font-bold tracking-tight text-[#2a3932]">On the floor</h2>
                    <span className="grid min-w-5 place-items-center rounded-full bg-[#eaf2eb] px-1.5 py-0.5 text-xs font-bold text-[#47735c]">{inNow.length}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#849088]">Ministers currently checked in for this service.</p>
                </div>
                <button
                  onClick={() => setFocusArrival((current) => current + 1)}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#e7ebe5] px-3 text-xs font-bold text-[#405348] transition hover:bg-[#f4f7f2]"
                ><PlusIcon /> Add arrival</button>
              </div>
              <NowTab d={d} nameOf={nameOf} inNow={inNow} signedOut={signedOut} onDone={say} />
              <div className="flex flex-wrap justify-between gap-2 border-t border-[#edf0ed] px-4 py-3 text-[11px] text-[#8a958e] sm:px-5">
                <span><span className="mr-1.5 inline-block size-1.5 rounded-full bg-[#8eaf91]" />Updates are saved on this device</span>
                <span>{d.syncedAt ? `Last synced ${timeOf(d.syncedAt)}` : ''}</span>
              </div>
            </section>

            <div className="grid gap-4">
              <section className="rounded-xl border border-[#e9ede8] bg-white p-4 shadow-[0_10px_35px_rgba(30,47,39,0.045)] sm:p-5" aria-labelledby="arrival-title">
                <PanelHeading icon={<PlusIcon />} tone="green" title="Quick arrival" description="Find a minister to check in." id="arrival-title" />
                <div className="mt-4">
                  <CheckInTab
                    d={d} byMinister={byMinister} onDone={say}
                    onSignOut={setQuickCheckout}
                    focusSignal={focusArrival}
                  />
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#8b968e]"><span className="mr-1 text-[#8aa875]" aria-hidden="true">✳</span>Usual roles are pre-filled to make check-in faster.</p>
              </section>

              <section className="rounded-xl border border-[#e9ede8] bg-white p-4 shadow-[0_10px_35px_rgba(30,47,39,0.045)] sm:p-5" aria-labelledby="tags-title">
                <PanelHeading icon={<TagIcon />} tone="amber" title="Tag count" description="Quick physical count check." id="tags-title" />
                <TagTab d={d} />
              </section>
            </div>
          </div>

          <RecentStrip entries={recentSignedOut} nameOf={nameOf} total={signedOut.length} />

          <footer className="flex flex-col justify-between gap-2 px-1 pb-2 pt-4 text-[11px] text-[#9aa39d] sm:flex-row">
            <span>Checkpoint <span className="px-1 text-[#c5ccc6]">·</span> A calmer way to keep count.</span>
            <span>Private desk access <span className="px-1 text-[#c5ccc6]">·</span> Offline changes sync when connected.</span>
          </footer>
        </>
      )}

      {quickCheckout && (
        <CheckOutSheet
          rec={quickCheckout}
          name={nameOf(quickCheckout.minister_id)}
          onClose={() => setQuickCheckout(null)}
          onConfirm={async (returned) => {
            await d.checkOut(quickCheckout, returned);
            const short = quickCheckout.tags_taken - returned;
            setQuickCheckout(null);
            say(short > 0
              ? `${nameOf(quickCheckout.minister_id)} signed out · ${plural(short, 'tag')} not returned`
              : `${nameOf(quickCheckout.minister_id)} signed out`);
          }}
        />
      )}

      {toast && (
        <div role="status" className="pb-safe fixed inset-x-0 bottom-0 z-50 flex justify-center px-4">
          <p className="rounded-xl bg-[#153b32] px-5 py-3 text-sm font-semibold text-white shadow-lg">{toast}</p>
        </div>
      )}
    </div>
  );
}

function ServiceBanner({ service }: { service: NonNullable<Desk['service']> }) {
  const serviceName = service.title ?? `${service.type[0].toUpperCase()}${service.type.slice(1)} service`;

  return (
    <section className="relative flex min-h-32 flex-col justify-between gap-5 overflow-hidden rounded-xl bg-gradient-to-br from-[#153b32] via-[#204b3c] to-[#294e3e] px-5 py-5 text-[#edf5ee] shadow-[0_12px_23px_rgba(23,62,52,0.08)] sm:flex-row sm:items-center sm:px-7 sm:py-6" aria-labelledby="service-title">
      <div className="pointer-events-none absolute -right-8 -top-32 size-80 rounded-full border border-white/[0.08]" aria-hidden="true">
        <span className="absolute inset-6 rounded-full border border-white/[0.06]" />
        <span className="absolute inset-14 rounded-full border border-white/[0.06]" />
      </div>
      <div className="relative z-10">
        <p className="flex items-center gap-2 text-[10px] font-bold tracking-[0.13em] text-[#c5d9c8]">
          <span className="size-1.5 rounded-full bg-[#c7ec83] shadow-[0_0_0_3px_rgba(199,236,131,0.13)]" />
          SERVICE IN PROGRESS <span className="font-medium tracking-normal text-[#8faa99]">· {service.type.toUpperCase()}</span>
        </p>
        <h2 id="service-title" className="mb-1 mt-2 text-xl font-bold tracking-tight text-[#f4f8f1] sm:text-[22px]">{serviceName}</h2>
        <p className="mb-0 text-xs text-[#bed0c4]">Check-in and sign-out are open for this service.</p>
      </div>
      <div className="relative z-10 flex items-center justify-between gap-4 sm:justify-end">
        <div className="flex items-center gap-2.5 border-r border-white/15 pr-4">
          <span className="text-xl text-[#d2e7bc]" aria-hidden="true">◷</span>
          <span>
            <strong className="block text-xs font-semibold text-[#f1f7ee]">{service.service_date}</strong>
            <small className="mt-1 block text-[10px] text-[#aac1b1]">Service date</small>
          </span>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/[0.07] px-3 py-2 text-xs font-semibold text-[#d4e5d7]">
          <span className="size-1.5 rounded-full bg-[#c7ec83]" />Open
        </span>
      </div>
    </section>
  );
}

function MetricCard({ label, value, context, tone, children }: {
  label: string;
  value: number;
  context: string;
  tone: 'green' | 'blue' | 'amber' | 'purple';
  children: ReactNode;
}) {
  const colors = {
    green: 'bg-[#eaf3ec] text-[#54856e]',
    blue: 'bg-[#edf2f8] text-[#5e80a3]',
    amber: 'bg-[#fbf3e5] text-[#aa7b34]',
    purple: 'bg-[#f0eef6] text-[#8174a0]',
  }[tone];

  return (
    <article className="min-h-[104px] rounded-xl border border-[#ebeee9] bg-white px-3.5 py-3.5 shadow-[0_10px_35px_rgba(30,47,39,0.045)] sm:min-h-[111px] sm:px-4">
      <div className="flex items-center justify-between gap-1 text-[9px] font-bold tracking-[0.06em] text-[#859088] sm:text-[10px]">
        <span className="leading-tight">{label}</span>
        <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${colors}`} aria-hidden="true">{children}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <strong className="text-[23px] font-bold leading-none tracking-tight text-[#24352e] tabular-nums sm:text-[25px]">{String(value).padStart(2, '0')}</strong>
        <span className="truncate text-[10px] text-[#87918a]">{context}</span>
      </div>
    </article>
  );
}

function PanelHeading({ icon, tone, title, description, id }: {
  icon: ReactNode;
  tone: 'green' | 'amber';
  title: string;
  description: string;
  id: string;
}) {
  const colors = tone === 'green' ? 'bg-[#eaf2eb] text-[#548167]' : 'bg-[#fbf2e4] text-[#a27839]';

  return (
    <div className="flex items-start gap-3">
      <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${colors}`} aria-hidden="true">{icon}</span>
      <div>
        <h2 id={id} className="text-sm font-bold text-[#2a3932]">{title}</h2>
        <p className="mt-1 text-xs text-[#849088]">{description}</p>
      </div>
    </div>
  );
}

function RecentStrip({ entries, nameOf, total }: { entries: CheckinRec[]; nameOf: (id: string) => string; total: number }) {
  return (
    <section className="mt-4 flex min-h-16 flex-wrap items-center gap-3 rounded-xl border border-[#eaeee9] bg-white px-3.5 py-3 shadow-[0_10px_35px_rgba(30,47,39,0.045)] sm:px-4" aria-label="Recent sign-outs">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#eaf2eb] text-[#578066]" aria-hidden="true">
        <CheckIcon />
      </span>
      <div className="flex min-w-[130px] flex-1 flex-col gap-0.5 sm:flex-none">
        <strong className="text-xs font-bold text-[#4c5d52]">Signed out today</strong>
        <span className="text-[11px] text-[#929c95]">{total ? `${plural(total, 'minister')} signed out` : 'No sign-outs yet'}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap gap-2 sm:justify-end">
        {entries.length ? entries.map((entry) => {
          const name = nameOf(entry.minister_id);
          const outstanding = entry.tags_taken - entry.tags_returned;
          return (
            <span key={entry.id} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[#eef0ed] bg-[#fcfdfb] px-2 py-1.5 text-xs text-[#66736b]">
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#eaf1e9] text-[9px] font-bold text-[#64806c]" aria-hidden="true">{personInitials(name)}</span>
              <span className="max-w-28 truncate">{name.split(/\s+/)[0]}</span>
              {entry.pending
                ? <span className="text-[10px] text-sky-700">Sending</span>
                : outstanding > 0
                  ? <span className="text-[10px] font-semibold text-amber-800">{outstanding} out</span>
                  : <span aria-label="saved">✓</span>}
            </span>
          );
        }) : <span className="text-xs text-[#9aa39c]">Your first sign-out will appear here.</span>}
      </div>
    </section>
  );
}

function personInitials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
}

function PlusIcon() {
  return <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current [stroke-width:1.8] [stroke-linecap:round]" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
}

function PeopleIcon() {
  return <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current [stroke-width:1.6] [stroke-linecap:round] [stroke-linejoin:round]"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20v-1.6a5.5 5.5 0 0 1 11 0V20ZM16 11l2 2 3-4" /></svg>;
}

function ClockIcon() {
  return <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current [stroke-width:1.6] [stroke-linecap:round]"><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></svg>;
}

function TagIcon() {
  return <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current [stroke-width:1.6] [stroke-linecap:round] [stroke-linejoin:round]"><path d="m20 13-7 7-10-10V3h7l10 10Z" /><circle cx="7.5" cy="7.5" r="1" /></svg>;
}

function ArrivalIcon() {
  return <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current [stroke-width:1.6] [stroke-linecap:round] [stroke-linejoin:round]"><path d="M12 3.5v3M12 17.5v3M3.5 12h3m11 0h3m-13.2-6.2 2.1 2.1m7.2 7.2 2.1 2.1m0-11.4-2.1 2.1m-7.2 7.2-2.1 2.1" /><circle cx="12" cy="12" r="4" /></svg>;
}

function CheckIcon() {
  return <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current [stroke-width:1.8] [stroke-linecap:round] [stroke-linejoin:round]" aria-hidden="true"><path d="M5 12.5 10 17l9-10" /></svg>;
}

/* ------------------------------------------------------------------ status */

function StatusBar({ d, onSignInAgain }: { d: Desk; onSignInAgain: () => void }) {
  const waiting = d.unsent.length;
  let tone = 'bg-emerald-50 text-emerald-900 ring-emerald-200';
  let text = 'Online · all saved';
  if (!d.online) { tone = 'bg-amber-50 text-amber-900 ring-amber-300'; text = waiting ? `Offline · ${plural(waiting, 'change')} saved on this phone` : 'Offline · changes will be saved on this phone'; }
  else if (waiting) { tone = 'bg-sky-50 text-sky-900 ring-sky-200'; text = `Sending ${plural(waiting, 'change')}…`; }

  return (
    <div className="space-y-2">
      <div className={`flex items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-sm ring-1 ${tone}`} role="status">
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

function CheckInTab({ d, byMinister, onDone, onSignOut, focusSignal }: {
  d: Desk;
  byMinister: Map<string, CheckinRec>;
  onDone: (m: string) => void;
  onSignOut: (rec: CheckinRec) => void;
  focusSignal: number;
}) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Minister | null>(null);
  const [active, setActive] = useState(0);
  const keyNav = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const nq = norm(q);

  useEffect(() => {
    if (focusSignal > 0) input.current?.focus();
  }, [focusSignal]);

  const available = useMemo(
    () => d.ministers.filter((m) => !byMinister.has(m.id) && (!nq || matches(m.full_name, nq))),
    [d.ministers, byMinister, nq],
  );
  const alreadyIn = useMemo(
    () => (nq ? d.ministers.filter((m) => byMinister.has(m.id) && matches(m.full_name, nq)) : []),
    [d.ministers, byMinister, nq],
  );
  const shown = nq ? available.slice(0, 12) : [];
  const shownRows = [...shown, ...alreadyIn.slice(0, Math.max(0, 12 - shown.length))];

  useEffect(() => { setActive(0); }, [nq]);
  useEffect(() => {
    if (!keyNav.current) return;
    keyNav.current = false;
    document.getElementById(`arrival-row-${shown[active]?.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, nq, shown, alreadyIn]);

  function act(m: Minister) {
    const rec = byMinister.get(m.id);
    if (!rec) setPicked(m);
    else if (!rec.checked_out_at) onSignOut(rec);
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      keyNav.current = true;
      setActive((current) => Math.min(current + 1, shownRows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      keyNav.current = true;
      setActive((current) => Math.max(current - 1, 0));
    } else if (e.key === 'Enter' && nq) {
      e.preventDefault();
      if (shownRows[active]) act(shownRows[active]);
    } else if (e.key === 'Escape') {
      setQ('');
    }
  }

  if (d.ministers.length === 0) {
    return <p className="rounded-2xl bg-white p-6 text-center text-slate-600 ring-1 ring-slate-200">No roster on this phone yet. Connect to the internet once so it can download.</p>;
  }

  return (
    <div>
      <input
        ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
        placeholder="Find a minister to check in…" aria-label="Search ministers to check in" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3.5 text-base outline-none transition placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-100 sm:text-lg"
      />
      {nq && <p className="mt-2 hidden text-[11px] text-[#8b968e] lg:block">Press <kbd className="rounded border border-[#dfe4df] bg-[#f8faf7] px-1">Enter</kbd> to act, <kbd className="rounded border border-[#dfe4df] bg-[#f8faf7] px-1">Esc</kbd> to clear.</p>}
      {nq ? (
        <ul className="mt-3 max-h-[min(40vh,320px)] divide-y divide-[#f0f2ef] overflow-y-auto rounded-lg border border-[#e8ece8] bg-white">
          {shown.map((m, index) => (
            <li key={m.id} id={`arrival-row-${m.id}`} aria-selected={index === active}>
              <button onClick={() => setPicked(m)} className={`flex min-h-12 w-full items-center justify-between px-3 py-2.5 text-left text-sm transition hover:bg-[#f8faf7] ${nq && index === active ? 'bg-[#eff6ef] shadow-[inset_3px_0_0_#94aa82]' : ''}`}>
                <span className="font-semibold text-[#35443c]">{m.full_name}</span>
                <span className="rounded-full bg-[#edf5ed] px-2 py-1 text-[10px] font-bold text-[#47735c]">Check in</span>
              </button>
            </li>
          ))}
          {alreadyIn.slice(0, Math.max(0, 12 - shown.length)).map((m, index) => (
            <li key={m.id} id={`arrival-row-${m.id}`} aria-selected={shown.length + index === active}>
              <button
                onClick={() => act(m)}
                className={`flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition hover:bg-[#f1f5f1] ${shown.length + index === active ? 'bg-[#eff6ef] shadow-[inset_3px_0_0_#94aa82]' : 'bg-[#f7f9f6]'}`}
              >
                <span className="truncate font-semibold text-[#68756d]">{m.full_name}</span>
                <span className="shrink-0 rounded-full bg-[#153b32] px-2.5 py-1 text-[10px] font-bold text-white">Check out</span>
              </button>
            </li>
          ))}
          {shown.length === 0 && alreadyIn.length === 0 && (
            <li className="px-3 py-5 text-center text-sm text-[#849088]">No one found with that name.</li>
          )}
        </ul>
      ) : (
        <div className="mt-3 rounded-lg border border-dashed border-[#dfe6df] bg-[#fcfdfb] px-3 py-5 text-center text-xs text-[#8b968e]">
          Search the roster by name to start a check-in.
        </div>
      )}
      {nq && available.length > shown.length && <p className="mt-2 text-center text-xs text-[#8b968e]">Showing {shown.length} of {available.length}. Keep typing to narrow it down.</p>}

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
  const submit = useRef<HTMLButtonElement>(null);
  const firstChip = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    (submit.current && !submit.current.disabled ? submit.current : firstChip.current)?.focus();
  }, []);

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

  let first = true;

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
                const ref = first ? firstChip : undefined;
                first = false;
                return (
                  <button
                    key={r.id} ref={ref} type="button" aria-pressed={on} onClick={() => toggle(r.id)}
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
        ref={submit} onClick={go} disabled={busy || chosen.size === 0}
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
  const roleInfo = useMemo(() => new Map(d.roles.map((r) => [r.id, r])), [d.roles]);

  const list = (showOut ? signedOut : inNow)
    .filter((c) => !nq || matches(`${nameOf(c.minister_id)} ${c.role_ids.map((id) => roleInfo.get(id)?.name ?? '').join(' ')}`, nq))
    .sort((a, b) => nameOf(a.minister_id).localeCompare(nameOf(b.minister_id)));

  return (
    <div>
      <input
        type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={showOut ? 'Find someone who signed out…' : 'Find someone on duty…'} aria-label={showOut ? 'Search signed-out ministers' : 'Search ministers on duty'}
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        className="w-full rounded-md border border-[#e8ece8] bg-[#fcfdfb] px-3 py-2.5 text-sm text-[#35463d] outline-none transition placeholder:text-[#a2aaa5] focus:border-[#9bbca1] focus:bg-white focus:ring-2 focus:ring-[#e8f0eb]"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => { setShowOut(false); setQ(''); }} aria-pressed={!showOut} className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${!showOut ? 'bg-[#153b32] text-white' : 'bg-white text-[#65756a] ring-1 ring-[#e6ebe6] hover:bg-[#f6f8f6]'}`}>Still in ({inNow.length})</button>
        <button onClick={() => { setShowOut(true); setQ(''); }} aria-pressed={showOut} className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${showOut ? 'bg-[#153b32] text-white' : 'bg-white text-[#65756a] ring-1 ring-[#e6ebe6] hover:bg-[#f6f8f6]'}`}>Signed out ({signedOut.length})</button>
      </div>

      <div className="mt-4 hidden grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_48px_86px] gap-3 border-b border-[#edf0ec] px-3 pb-2 text-[9px] font-bold tracking-[0.08em] text-[#9aa39d] md:grid">
        <span>MINISTER</span><span>ASSIGNED ROLES</span><span className="text-center">TAGS</span><span />
      </div>
      <ul className="mt-2 max-h-[min(55vh,620px)] divide-y divide-[#f0f2ef] overflow-y-auto rounded-lg border border-[#e8ece8] bg-white">
        {list.map((c) => {
          const short = Math.max(0, c.tags_taken - c.tags_returned);
          const roles = c.role_ids.map((id) => roleInfo.get(id)).filter((r): r is RoleInfo => r !== undefined);
          const name = nameOf(c.minister_id);
          return (
            <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-3 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_48px_86px] md:gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#eaf1e9] text-[10px] font-bold text-[#476953]" aria-hidden="true">{personInitials(name)}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-[#35443c]">{name}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-[#9aa39c]">In since {timeOf(c.checked_in_at)}{c.pending && <span className="ml-1.5 font-semibold text-sky-700">Sending</span>}</span>
                </span>
              </div>
              <div className="col-span-2 flex flex-wrap gap-1 md:col-span-1">
                {roles.map((r) => (
                  <span key={r.id} className="max-w-full truncate rounded bg-[#f2f5f1] px-1.5 py-1 text-[10px] text-[#607367]">{r.sub_department} · {r.name}</span>
                ))}
                {roles.length === 0 && <span className="text-[11px] text-[#9aa39c]">No roles recorded</span>}
              </div>
              <span className={`text-xs font-semibold md:text-center ${short > 0 ? 'text-[#a57628]' : 'text-[#68756d]'}`}>
                {short > 0 ? `${short} out` : c.tags_taken === 0 ? '—' : 'All back'}
              </span>
              {c.checked_out_at ? (
                <span className="justify-self-end text-[11px] font-semibold text-[#64806c] md:text-right">Signed out</span>
              ) : (
                <button
                  onClick={() => setPicked(c)}
                  aria-label={`Check out ${name}`}
                  className="min-h-10 rounded-md bg-[#153b32] px-3 text-xs font-bold text-white transition hover:bg-[#204e42] md:justify-self-end"
                >Check out</button>
              )}
            </li>
          );
        })}
        {list.length === 0 && <li className="px-4 py-8 text-center text-sm text-[#89958d]">{nq ? 'No one found.' : showOut ? 'No one has signed out yet.' : 'No one is checked in.'}</li>}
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
  const submit = useRef<HTMLButtonElement>(null);
  const short = rec.tags_taken - returned;

  useEffect(() => { submit.current?.focus(); }, []);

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
      <button ref={submit} onClick={go} disabled={busy} className="mt-6 w-full rounded-2xl bg-slate-900 px-4 py-4 text-xl font-bold text-white active:bg-slate-700 disabled:opacity-60">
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
    <div className="mt-4">
      <div className="flex items-center justify-between gap-3 rounded-lg bg-[#f8f9f6] px-3 py-3">
        <div>
          <span className="block text-[11px] text-[#8c978f]">Expected at desk</span>
          <strong id="expected-tags" className="mt-1 block text-xl font-bold leading-none text-[#42584a] tabular-nums">{d.expected}</strong>
        </div>
        <span className="text-sm text-[#b3bcb5]" aria-hidden="true">=</span>
        <div className="text-right">
          <span className="block text-[11px] text-[#8c978f]">Initial count</span>
          <strong className="mt-1 block text-xl font-bold leading-none text-[#42584a] tabular-nums">{d.service!.initial_tag_count}</strong>
        </div>
      </div>

      <div className="mt-3">
        <label className="block text-xs font-semibold text-[#66746b]" htmlFor="counted">Physical count now</label>
        <div className="mt-2 flex gap-2">
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md border border-[#e5eae5] px-3">
            <input
              id="counted" type="number" min="0" max="9999" inputMode="numeric" value={value}
              onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="w-full min-w-0 border-0 bg-transparent text-sm text-[#34443b] outline-none"
            />
            <span className="text-[11px] text-[#9ba59e]">tags</span>
          </div>
          <button
            onClick={submit} disabled={busy || !Number.isInteger(counted) || !d.online}
            className="min-h-11 shrink-0 rounded-md bg-[#153b32] px-3 text-xs font-bold text-white transition hover:bg-[#224d42] disabled:cursor-not-allowed disabled:bg-[#d9dfda] disabled:text-[#7d8981]"
          >{busy ? 'Checking…' : d.online ? 'Record count' : 'Needs internet'}</button>
        </div>
        <p className="mb-0 mt-2 text-[11px] leading-relaxed text-[#8b968e]">Count while check-ins are paused so the numbers line up.</p>
        {err && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200">{err}</p>}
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
