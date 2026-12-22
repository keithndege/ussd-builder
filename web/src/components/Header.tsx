'use client';

import Link from 'next/link';
import { useAuth } from './AuthProvider';
import type { Environment } from '@/lib/types';

export function Header({ env, page }: { env?: Environment; page?: 'reports' | 'users' }) {
  const { user, signOut } = useAuth();
  return (
    <>
      <header className="app-header">
        <Link href="/sandbox" className="brand">
          <span className="brand-mark" aria-hidden="true">
            *#
          </span>
          USSD Builder
        </Link>
        <div className="header-spacer" />
        <Link href="/reports" className="header-link" aria-current={page === 'reports' ? 'page' : undefined}>
          Reports
        </Link>
        {user?.role === 'admin' && (
          <Link href="/users" className="header-link" aria-current={page === 'users' ? 'page' : undefined}>
            Users
          </Link>
        )}
        <nav className="env-switch" aria-label="Environment">
          <Link href="/sandbox" aria-current={env === 'sandbox' ? 'page' : undefined}>
            <span className="dot" aria-hidden="true" />
            Sandbox
          </Link>
          <Link href="/live" aria-current={env === 'live' ? 'page' : undefined}>
            <span className="dot dot-live" aria-hidden="true" />
            Live
          </Link>
        </nav>
        {user && (
          <div className="header-user">
            <span>
              {user.name} <small>{user.role === 'admin' ? 'Admin' : 'Editor'}</small>
            </span>
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        )}
      </header>
      {env === 'sandbox' && (
        <div className="env-banner env-banner-sandbox" role="note">
          Sandbox: changes here never reach real customers.
        </div>
      )}
      {env === 'live' && (
        <div className="env-banner env-banner-live" role="note">
          <span className="dot dot-live" aria-hidden="true" />
          Live is read-only. Promote tested versions from Sandbox.
        </div>
      )}
    </>
  );
}
