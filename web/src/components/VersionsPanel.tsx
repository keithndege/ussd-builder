'use client';

import { useState } from 'react';
import { useIsAdmin } from './AuthProvider';
import { Icon } from './Icon';
import type { Environment, VersionSummary } from '@/lib/types';

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });

export function VersionsPanel({
  env,
  versions,
  dirty,
  busy,
  onSaveVersion,
  onRestore,
  onPromote,
  onRollback,
  onClose,
}: {
  env: Environment;
  versions: VersionSummary[] | null;
  dirty: boolean;
  busy: boolean;
  onSaveVersion: (note: string) => void;
  onRestore: (version: number) => void;
  onPromote: (version: number) => void;
  onRollback: (version: number) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const isAdmin = useIsAdmin();

  return (
    <div className="drawer" role="complementary" aria-label="Versions">
      <div className="drawer-head">
        <h2>{env === 'sandbox' ? 'Versions' : 'Live versions'}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close versions">
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="drawer-body">
        {env === 'sandbox' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSaveVersion(note);
              setNote('');
            }}
          >
            <div className="field">
              <label htmlFor="version-note">What changed?</label>
              <input
                id="version-note"
                className="input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Added the KYC steps"
              />
              <span className="hint">
                A saved version is frozen. Test it, then {isAdmin ? 'promote it to Live' : 'ask an admin to promote it to Live'}.
                {dirty ? ' Your unsaved changes are saved to the draft first.' : ''}
              </span>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Save version
            </button>
          </form>
        )}

        <div style={{ marginTop: env === 'sandbox' ? 24 : 0 }}>
          {versions === null && <p className="inspector-empty">Loading versions...</p>}
          {versions?.length === 0 && (
            <p className="inspector-empty">
              {env === 'sandbox'
                ? 'No versions yet. Save one when the flow is ready to test.'
                : 'Nothing has been promoted to Live yet.'}
            </p>
          )}
          {versions?.map((v) => (
            <div className="version-item" key={v.id}>
              <div className="version-top">
                Version {v.version}
                {v.isCurrent && <span className={`chip ${env === 'live' ? 'chip-live' : ''}`}>Current</span>}
              </div>
              {v.note && <p className="version-note">{v.note}</p>}
              <div className="version-meta">
                {fmt(v.createdAt)}
                {v.source ? `, ${v.source}` : ''}
                {v.createdBy ? `, by ${v.createdBy}` : ''}
              </div>
              <div className="version-actions">
                {env === 'sandbox' ? (
                  <>
                    <button type="button" className="btn btn-sm" onClick={() => onRestore(v.version)} disabled={busy}>
                      Open on canvas
                    </button>
                    {isAdmin && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => onPromote(v.version)} disabled={busy}>
                        <Icon name="rocket" size={14} /> Promote to Live
                      </button>
                    )}
                  </>
                ) : (
                  !v.isCurrent &&
                  isAdmin && (
                    <button type="button" className="btn btn-sm" onClick={() => onRollback(v.version)} disabled={busy}>
                      Roll back to this
                    </button>
                  )
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
