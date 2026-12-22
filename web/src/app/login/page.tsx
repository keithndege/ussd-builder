'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { clearToken, getToken, safeNext, setToken } from '@/lib/auth';
import type { AuthStatus, SignInResult } from '@/lib/types';

type Mode = 'loading' | 'login' | 'setup' | 'change';

/** Sign in, create the first admin, or change a temporary password. */
export default function LoginPage() {
  const [mode, setMode] = useState<Mode>('loading');
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Read ?next= and ?change= in the browser (this page has no server-side data).
  const params = () => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);

  useEffect(() => {
    if (params().get('change') === '1' && getToken()) {
      setMode('change');
      return;
    }
    api.authStatus().then(
      (s) => {
        setStatus(s);
        setMode(s.needsSetup ? 'setup' : 'login');
      },
      (e: Error) => {
        setError(e.message);
        setMode('login');
      },
    );
  }, []);

  const finish = (result: SignInResult) => {
    setToken(result.token);
    if (result.user.mustChangePassword) {
      setMode('change');
      setBusy(false);
    } else {
      window.location.assign(safeNext(params().get('next')));
    }
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="login-page">
      <div className="login-card">
        <div className="brand login-brand">
          <span className="brand-mark" aria-hidden="true">
            *#
          </span>
          USSD Builder
        </div>

        {mode === 'loading' && <p className="hint">Loading…</p>}

        {mode === 'login' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => finish(await api.login(String(f.get('email')), String(f.get('password')))));
            }}
          >
            <h1>Sign in</h1>
            <div className="field">
              <label htmlFor="email">Work email</label>
              <input id="email" name="email" type="email" className="input" autoComplete="username" required />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" name="password" type="password" className="input" autoComplete="current-password" required />
            </div>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn btn-primary login-submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            <p className="hint">Forgot your password? Ask an admin to set a temporary one.</p>
          </form>
        )}

        {mode === 'setup' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (f.get('password') !== f.get('confirm')) return setError('The two passwords are different.');
              void run(async () =>
                finish(
                  await api.setup({
                    code: String(f.get('code')),
                    name: String(f.get('name')),
                    email: String(f.get('email')),
                    password: String(f.get('password')),
                  }),
                ),
              );
            }}
          >
            <h1>Create the first admin</h1>
            {status?.setupEnabled ? (
              <p className="hint">
                No one has an account yet. Enter the setup code from <code>AUTH_SETUP_CODE</code> in <code>api/.env</code>
                . This works only once: after this, admins add everyone else on the Users page.
              </p>
            ) : (
              <p className="error-text" role="alert">
                Setup is off. Put <code>AUTH_SETUP_CODE</code> (16 characters or more) in <code>api/.env</code> and
                restart the API.
              </p>
            )}
            <div className="field">
              <label htmlFor="code">Setup code</label>
              <input id="code" name="code" type="password" className="input" autoComplete="off" required />
            </div>
            <div className="field">
              <label htmlFor="name">Your name</label>
              <input id="name" name="name" className="input" autoComplete="name" required minLength={2} />
            </div>
            <div className="field">
              <label htmlFor="email">Work email</label>
              <input id="email" name="email" type="email" className="input" autoComplete="username" required />
            </div>
            <NewPasswordFields />
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn btn-primary login-submit" disabled={busy || !status?.setupEnabled}>
              Create admin and sign in
            </button>
          </form>
        )}

        {mode === 'change' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (f.get('password') !== f.get('confirm')) return setError('The two new passwords are different.');
              void run(async () => {
                await api.changePassword(String(f.get('current')), String(f.get('password')));
                window.location.assign(safeNext(params().get('next')));
              });
            }}
          >
            <h1>Choose your own password</h1>
            <p className="hint">You signed in with a temporary password. Choose a new one to continue.</p>
            <div className="field">
              <label htmlFor="current">Temporary password</label>
              <input id="current" name="current" type="password" className="input" autoComplete="current-password" required />
            </div>
            <NewPasswordFields />
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn btn-primary login-submit" disabled={busy}>
              Save password
            </button>
            <button
              type="button"
              className="btn btn-quiet login-submit"
              onClick={() => {
                clearToken();
                window.location.assign('/login');
              }}
            >
              Sign out
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

function NewPasswordFields() {
  return (
    <>
      <div className="field">
        <label htmlFor="password">New password</label>
        <input id="password" name="password" type="password" className="input" autoComplete="new-password" required minLength={10} />
        <span className="hint">At least 10 characters. A short sentence is easy to remember and hard to guess.</span>
      </div>
      <div className="field">
        <label htmlFor="confirm">New password again</label>
        <input id="confirm" name="confirm" type="password" className="input" autoComplete="new-password" required minLength={10} />
      </div>
    </>
  );
}
