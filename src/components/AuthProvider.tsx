'use client';

import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getStore } from '@/lib/offline/db';
import { classifyError } from '@/lib/errors';
import { fetchProfile, type Profile } from '@/lib/supabase/api';
import { getSupabase } from '@/lib/supabase/client';

type Status = 'loading' | 'config' | 'signedOut' | 'noProfile' | 'ready';

type Ctx = {
  status: Status;
  client: SupabaseClient | null;
  profile: Profile | null;
  email: string | null;
  /** Returns the number of unsent changes if signing out would lose them (nothing is signed out then). */
  signOut: (force?: boolean) => Promise<number>;
};

const AuthContext = createContext<Ctx | null>(null);
export const useAuth = () => {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
};

const profileKey = (uid: string) => `cp_profile_${uid}`;

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useMemo(() => getSupabase(), []);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileState, setProfileState] = useState<'loading' | 'ok' | 'none'>('loading');

  useEffect(() => {
    if (!client) return;
    void client.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = client.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, [client]);

  const uid = session?.user.id ?? null;
  useEffect(() => {
    if (!client || !uid) { setProfile(null); setProfileState('loading'); return; }
    let alive = true;
    setProfileState('loading');
    fetchProfile(client, uid)
      .then((p) => {
        if (!alive) return;
        try { p ? localStorage.setItem(profileKey(uid), JSON.stringify(p)) : localStorage.removeItem(profileKey(uid)); } catch { /* private mode */ }
        setProfile(p);
        setProfileState(p ? 'ok' : 'none');
      })
      .catch((e) => {
        if (!alive) return;
        // Offline at start-up: trust the last profile this device saw for this account.
        if (classifyError(e).kind !== 'business') {
          try {
            const cached = localStorage.getItem(profileKey(uid));
            if (cached) { setProfile(JSON.parse(cached)); setProfileState('ok'); return; }
          } catch { /* ignore */ }
        }
        setProfile(null);
        setProfileState('none');
      });
    return () => { alive = false; };
  }, [client, uid]);

  const signOut = useCallback(async (force = false) => {
    const store = getStore();
    const unsent = (await store.listQueue()).filter((o) => !o.error).length;
    if (unsent > 0 && !force) return unsent;
    await store.clearAll();
    try { if (uid) localStorage.removeItem(profileKey(uid)); } catch { /* ignore */ }
    await client?.auth.signOut();
    return 0;
  }, [client, uid]);

  let status: Status;
  if (!client) status = 'config';
  else if (session === undefined) status = 'loading';
  else if (!session) status = 'signedOut';
  else if (profileState === 'loading') status = 'loading';
  else status = profileState === 'ok' ? 'ready' : 'noProfile';

  const value = useMemo<Ctx>(
    () => ({ status, client, profile, email: session?.user.email ?? null, signOut }),
    [status, client, profile, session, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
