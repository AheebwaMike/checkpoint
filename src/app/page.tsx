'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';

/** Sends each signed-in person to the page for their role. */
export default function Home() {
  return (
    <AppShell>
      <Redirect />
    </AppShell>
  );
}

function Redirect() {
  const router = useRouter();
  const { profile } = useAuth();
  const role = profile?.app_role;
  useEffect(() => {
    if (!role) return;
    router.replace(role === 'desk' ? '/desk' : '/lead'); // leaders open and close the service, so they start there
  }, [role, router]);
  return <p className="p-6 text-center text-slate-600">Opening…</p>;
}
