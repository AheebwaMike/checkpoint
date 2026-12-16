'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AppRole } from '@/lib/types';
import type { Profile } from '@/lib/supabase/api';
import { useAuth } from './AuthProvider';
import { LoginForm } from './LoginForm';

const ROLE_LABEL: Record<AppRole, string> = {
  desk: 'Desk', sub_leader: 'Sub-department leader', team_leader: 'Team leader', admin: 'Admin',
};

function Centered({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10 text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <div className="mt-3 space-y-3 text-slate-600">{children}</div>
    </main>
  );
}

/** Wraps every signed-in page: handles setup, login, missing access and the top bar. */
export function AppShell({ roles, wide = false, children }: { roles?: AppRole[]; wide?: boolean; children: ReactNode }) {
  const { status, profile, email, signOut } = useAuth();

  if (status === 'loading') return <Centered title="Loading…" />;
  if (status === 'config') {
    return (
      <Centered title="Setup needed">
        <p>The Supabase connection is not configured.</p>
        <p className="text-sm">Copy <code className="rounded bg-slate-200 px-1">.env.example</code> to <code className="rounded bg-slate-200 px-1">.env.local</code>, fill in the two values, and restart.</p>
      </Centered>
    );
  }
  if (status === 'signedOut') return <LoginForm />;

  async function leave() {
    const unsent = await signOut();
    if (unsent > 0 && window.confirm(`${unsent} check-in/out change(s) have not reached the server yet and would be lost. Sign out anyway?`)) {
      await signOut(true);
    }
  }

  const signOutButton = (
    <button onClick={leave} className="rounded-lg px-3 py-2 text-sm font-medium text-slate-300 active:bg-slate-700">Sign out</button>
  );

  if (status === 'noProfile') {
    return (
      <Centered title="No access yet">
        <p>You are signed in{email ? ` as ${email}` : ''}, but no role has been assigned to this account.</p>
        <p className="text-sm">Ask an admin to give you access, then sign in again.</p>
        <div className="inline-block rounded-lg bg-slate-900">{signOutButton}</div>
      </Centered>
    );
  }

  const role = profile!.app_role;
  const isLeader = role !== 'desk';
  const canDesk = role !== 'sub_leader';

  if (roles && !roles.includes(role)) {
    return (
      <Centered title="Not for your role">
        <p>This page is not available to {ROLE_LABEL[role].toLowerCase()} accounts.</p>
        <Link href="/" className="inline-block rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white">Go to my page</Link>
      </Centered>
    );
  }

  if (wide) {
    return (
      <DeskAppShell profile={profile!} isLeader={isLeader} canDesk={canDesk} onSignOut={leave}>
        {children}
      </DeskAppShell>
    );
  }

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 bg-slate-900 pt-safe text-white">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{profile!.display_name}</p>
            <p className="truncate text-xs text-slate-400">{ROLE_LABEL[role]}</p>
          </div>
          {isLeader && (
            <nav className="flex gap-1" aria-label="Main">
              {canDesk && <Link href="/desk" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-200 active:bg-slate-700">Desk</Link>}
              <Link href="/lead" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-200 active:bg-slate-700">Leaders</Link>
            </nav>
          )}
          {signOutButton}
        </div>
      </header>
      <div className="mx-auto max-w-3xl">{children}</div>
    </div>
  );
}

function DeskAppShell({ profile, isLeader, canDesk, onSignOut, children }: {
  profile: Profile;
  isLeader: boolean;
  canDesk: boolean;
  onSignOut: () => Promise<void>;
  children: ReactNode;
}) {
  const initials = profile.display_name.split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
  const navClass = 'flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold transition';

  return (
    <div className="min-h-dvh bg-[#f7f8f5] text-[#1d2925]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col overflow-y-auto bg-[#153b32] px-[17px] py-7 text-[#dce8df] lg:flex">
        <Link href="/" className="flex items-center gap-3 px-2 text-white" aria-label="Checkpoint home">
          <span className="grid size-10 place-items-center rounded-xl border border-white/20 bg-white/10">
            <svg viewBox="0 0 32 32" fill="none" className="w-7 stroke-[#d2f29b] stroke-[1.7] [stroke-linecap:round] [stroke-linejoin:round]" aria-hidden="true">
              <path d="M7 16.5 13.2 23 25 9" />
              <path d="M16 3.5c4.2 0 7.8 1.6 10.5 4.3v8.4c0 6.2-4.3 10.5-10.5 12.3C9.8 26.7 5.5 22.4 5.5 16.2V7.8C8.2 5.1 11.8 3.5 16 3.5Z" />
            </svg>
          </span>
          <span>
            <strong className="block text-lg font-extrabold tracking-tight">checkpoint</strong>
            <span className="block text-[9px] font-bold tracking-[0.16em] text-[#a7bcb0]">SECURITY NEXTGEN</span>
          </span>
        </Link>

        <p className="mb-3 mt-12 px-2 text-[10px] font-bold tracking-[0.16em] text-[#91a99c]">WORKSPACE</p>
        <nav className="grid gap-1.5" aria-label="Main navigation">
          {canDesk && (
            <Link href="/desk" aria-current="page" className={`relative ${navClass} bg-white/10 text-[#eff8e6] before:absolute before:left-0 before:h-6 before:w-[3px] before:rounded-r before:bg-[#d2ed9d]`}>
              <GridIcon />
              <span className="flex-1">Desk overview</span>
              <span className="size-1.5 rounded-full bg-[#d1ed9a]" aria-hidden="true" />
            </Link>
          )}
          {isLeader && (
            <Link href="/lead" className={`${navClass} text-[#c2d1c7] hover:bg-white/10 hover:text-white`}>
              <FollowUpIcon />
              <span>Leaders</span>
            </Link>
          )}
        </nav>

        <div className="mt-auto">
          <div className="rounded-xl border border-white/10 bg-black/10 p-3.5">
            <span className="grid size-6 place-items-center rounded-full bg-white/10 text-sm font-bold text-[#c9e6a1]" aria-hidden="true">?</span>
            <strong className="mt-3 block text-xs text-[#edf4ed]">Desk tip</strong>
            <p className="mb-0 mt-1.5 text-xs leading-relaxed text-[#a0b2a7]">If the connection drops, desk changes stay on this device and sync when you’re back online.</p>
          </div>
          <div className="mt-4 flex items-center gap-2.5 border-t border-white/10 px-1 pt-4">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#566a4b] text-xs font-bold text-[#e9f4d7]" aria-hidden="true">{initials}</span>
            <span className="min-w-0 flex-1">
              <strong className="block truncate text-xs text-[#edf3ee]">{profile.display_name}</strong>
              <small className="mt-0.5 block truncate text-[10px] text-[#9cb0a4]">{ROLE_LABEL[profile.app_role]}</small>
            </span>
            <button onClick={() => void onSignOut()} className="rounded-lg p-2 text-xs font-semibold text-[#c2d1c7] hover:bg-white/10 hover:text-white">Sign out</button>
          </div>
        </div>
      </aside>

      <div className="min-h-dvh lg:pl-[248px]">
        <header className="sticky top-0 z-20 border-b border-[#e8ebe7] bg-white/90 pt-safe backdrop-blur">
          <div className="mx-auto flex h-16 max-w-[1390px] items-center justify-between gap-3 px-4 sm:px-7">
            <div className="hidden items-center gap-2 text-xs text-[#89918c] md:flex">
              <span>Security NextGen</span><span className="text-[#b7bfba]">/</span><strong className="font-semibold text-[#3c4943]">Desk</strong>
            </div>
            <Link href="/desk" className="flex min-w-0 items-center gap-2 text-[#153b32] lg:hidden" aria-label="Checkpoint desk">
              <span className="grid size-8 place-items-center rounded-lg bg-[#153b32] text-lg font-bold text-[#d2f29b]" aria-hidden="true">✓</span>
              <span className="truncate text-sm font-extrabold tracking-tight">checkpoint</span>
            </Link>
            <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
              {isLeader && (
                <Link href="/lead" className="rounded-lg px-2.5 py-2 text-sm font-semibold text-[#506258] hover:bg-[#f1f5ef] hover:text-[#153b32]">Leaders</Link>
              )}
              <span className="hidden text-xs font-medium text-[#68756e] sm:inline">{profile.display_name}</span>
              <span className="grid size-8 place-items-center rounded-full bg-[#566a4b] text-[10px] font-bold text-[#e9f4d7] sm:hidden" aria-label={profile.display_name}>{initials}</span>
              <button onClick={() => void onSignOut()} className="rounded-lg px-2.5 py-2 text-xs font-semibold text-[#405348] hover:bg-[#f1f5ef] lg:hidden">Sign out</button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1390px]">{children}</main>
      </div>
    </div>
  );
}

function GridIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px] shrink-0 fill-none stroke-current [stroke-width:1.6]" aria-hidden="true">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function FollowUpIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px] shrink-0 fill-none stroke-current [stroke-width:1.6] [stroke-linecap:round] [stroke-linejoin:round]" aria-hidden="true">
      <path d="M6 4.5h12a2 2 0 0 1 2 2v14l-3.5-2-3.5 2-3.5-2-3.5 2v-14a2 2 0 0 1 2-2Z" />
      <path d="M9 9h6M9 13h6" />
    </svg>
  );
}
