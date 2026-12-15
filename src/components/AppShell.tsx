'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AppRole } from '@/lib/types';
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
export function AppShell({ roles, children }: { roles?: AppRole[]; children: ReactNode }) {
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
