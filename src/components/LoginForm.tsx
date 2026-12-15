'use client';

import { useState, type FormEvent } from 'react';
import { useAuth } from './AuthProvider';

type Mode = 'password' | 'code';

export function LoginForm() {
  const { client } = useAuth();
  const [mode, setMode] = useState<Mode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!client) return null;

  const fail = (text: string) => { setMessage(text); setBusy(false); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!client || busy) return;
    setBusy(true);
    setMessage(null);
    const addr = email.trim().toLowerCase();

    if (mode === 'password') {
      const { error } = await client.auth.signInWithPassword({ email: addr, password });
      if (error) return fail(/fetch|network/i.test(error.message)
        ? 'No connection. Sign-in needs the internet.'
        : 'That email and password do not match.');
    } else if (!codeSent) {
      const { error } = await client.auth.signInWithOtp({ email: addr, options: { shouldCreateUser: false } });
      if (error) return fail(/fetch|network/i.test(error.message)
        ? 'No connection. Sign-in needs the internet.'
        : 'Could not send a code. Check the email address, or ask an admin to invite you.');
      setCodeSent(true);
      setMessage('We sent a code to your email. Enter it below.');
    } else {
      const { error } = await client.auth.verifyOtp({ email: addr, token: code.trim(), type: 'email' });
      if (error) return fail('That code did not work. Check it, or request a new one.');
    }
    setBusy(false);
  }

  const field = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-lg outline-none focus:border-amber-500';

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 text-3xl text-amber-400" aria-hidden>✓</div>
        <h1 className="text-3xl font-bold tracking-tight">Checkpoint</h1>
        <p className="mt-1 text-slate-600">Security NextGen check-in</p>
      </div>

      <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <label className="block text-sm font-medium text-slate-700">
          Email
          <input
            type="email" required autoComplete="email" inputMode="email" autoCapitalize="none"
            value={email} onChange={(e) => setEmail(e.target.value)} disabled={codeSent} className={field}
          />
        </label>

        {mode === 'password' && (
          <label className="block text-sm font-medium text-slate-700">
            Password
            <input
              type="password" required autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)} className={field}
            />
          </label>
        )}

        {mode === 'code' && codeSent && (
          <label className="block text-sm font-medium text-slate-700">
            Code from your email
            <input
              required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" maxLength={10}
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className={field + ' tracking-[0.3em]'}
            />
          </label>
        )}

        {message && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{message}</p>}

        <button
          type="submit" disabled={busy}
          className="w-full rounded-xl bg-slate-900 px-4 py-3.5 text-lg font-semibold text-white active:bg-slate-700 disabled:opacity-60"
        >
          {busy ? 'Please wait…' : mode === 'password' ? 'Sign in' : codeSent ? 'Verify code' : 'Email me a code'}
        </button>

        <button
          type="button"
          onClick={() => { setMode(mode === 'password' ? 'code' : 'password'); setCodeSent(false); setCode(''); setMessage(null); }}
          className="w-full py-2 text-sm font-medium text-slate-600 underline underline-offset-4"
        >
          {mode === 'password' ? 'Use an emailed code instead' : 'Use a password instead'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-slate-500">Access is by invitation. Ask the team leader if you cannot sign in.</p>
    </main>
  );
}
