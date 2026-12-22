'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { Header } from '@/components/Header';
import { api } from '@/lib/api';
import type { Role, UserRow } from '@/lib/types';

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' }) : 'Never';

/** Admins only: add people, set their role, switch accounts off, set temporary passwords. */
export default function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resetFor, setResetFor] = useState<UserRow | null>(null);

  const load = useCallback(() => {
    api.users().then(setUsers, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const act = async (action: () => Promise<unknown>, done: string) => {
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(done);
      load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  if (me?.role !== 'admin') {
    return (
      <>
        <Header page="users" />
        <main className="page">
          <h1>Users</h1>
          <p className="error-text">Only admins can manage users.</p>
        </main>
      </>
    );
  }

  return (
    <>
      <Header page="users" />
      <main className="page">
        <div className="page-head">
          <div>
            <h1>Users</h1>
            <p>
              <strong>Editors</strong> build and test flows in Sandbox. <strong>Admins</strong> can also promote to Live,
              roll back, link USSD codes and manage users.
            </p>
          </div>
        </div>

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="notice-text" role="status">
            {notice}
          </p>
        )}

        <section className="report-card" aria-labelledby="people-title">
          <h2 id="people-title">People</h2>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last sign-in</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {users?.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        {u.name}
                        {self && <small> (you)</small>}
                      </td>
                      <td>{u.email}</td>
                      <td>
                        <select
                          className="select select-sm"
                          aria-label={`Role for ${u.name}`}
                          value={u.role}
                          disabled={self}
                          onChange={(e) => {
                            const role = e.target.value as Role;
                            void act(() => api.updateUser(u.id, { role }), `${u.name} is now an ${role}. They need to sign in again.`);
                          }}
                        >
                          <option value="editor">Editor</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td>
                        <span className={`chip ${u.active ? 'chip-live' : 'chip-muted'}`}>{u.active ? 'Active' : 'Switched off'}</span>
                        {u.locked && <small className="row-note">Locked after wrong passwords</small>}
                        {u.mustChangePassword && <small className="row-note">Has a temporary password</small>}
                      </td>
                      <td>{fmt(u.lastLoginAt)}</td>
                      <td className="row-actions">
                        {!self && (
                          <>
                            <button type="button" className="btn btn-sm" onClick={() => setResetFor(u)}>
                              Set temporary password
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm btn-quiet${u.active ? ' btn-danger' : ''}`}
                              onClick={() =>
                                void act(
                                  () => api.updateUser(u.id, { active: !u.active }),
                                  u.active ? `${u.name} is switched off and signed out.` : `${u.name} can sign in again.`,
                                )
                              }
                            >
                              {u.active ? 'Switch off' : 'Switch on'}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="report-card" aria-labelledby="add-title" style={{ marginTop: 16 }}>
          <h2 id="add-title">Add someone</h2>
          <p className="hint">
            Give them the temporary password yourself (in person or by phone, not in a group chat). They choose their own
            password when they first sign in.
          </p>
          <form
            className="user-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              const ok = await act(
                () =>
                  api.createUser({
                    name: String(f.get('name')),
                    email: String(f.get('email')),
                    role: f.get('role') as Role,
                    temporaryPassword: String(f.get('temporaryPassword')),
                  }),
                `${String(f.get('name'))} was added.`,
              );
              if (ok) form.reset();
            }}
          >
            <div className="field">
              <label htmlFor="new-name">Name</label>
              <input id="new-name" name="name" className="input" required minLength={2} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="new-email">Work email</label>
              <input id="new-email" name="email" type="email" className="input" required autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="new-role">Role</label>
              <select id="new-role" name="role" className="select" defaultValue="editor">
                <option value="editor">Editor</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="new-pass">Temporary password</label>
              <input id="new-pass" name="temporaryPassword" type="password" className="input" required minLength={10} autoComplete="new-password" />
            </div>
            <button type="submit" className="btn btn-primary">
              Add
            </button>
          </form>
        </section>

        {resetFor && (
          <div className="dialog-backdrop" role="presentation" onClick={() => setResetFor(null)}>
            <form
              className="dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="reset-title"
              onClick={(e) => e.stopPropagation()}
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const target = resetFor;
                const ok = await act(
                  () => api.resetPassword(target.id, String(f.get('temporaryPassword'))),
                  `${target.name} has a new temporary password and was signed out.`,
                );
                if (ok) setResetFor(null);
              }}
            >
              <h2 id="reset-title">Temporary password for {resetFor.name}</h2>
              <p className="hint">They are signed out everywhere and must choose a new password when they next sign in.</p>
              <div className="field">
                <label htmlFor="reset-pass">Temporary password</label>
                <input id="reset-pass" name="temporaryPassword" type="password" className="input" required minLength={10} autoFocus autoComplete="new-password" />
              </div>
              <div className="dialog-actions">
                <button type="button" className="btn" onClick={() => setResetFor(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Set password
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </>
  );
}
