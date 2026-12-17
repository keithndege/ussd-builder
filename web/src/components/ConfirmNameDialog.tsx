'use client';

import { useState } from 'react';
import { Dialog } from './Dialog';

/** A confirmation that makes the person type the flow name before something risky happens. */
export function ConfirmNameDialog({
  title,
  lead,
  flowName,
  actionLabel,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  lead: string;
  flowName: string;
  actionLabel: string;
  danger?: boolean;
  onConfirm: (typedName: string) => Promise<void>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(typed);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog title={title} lead={lead} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="confirm-name">
            Type <strong>{flowName}</strong> to confirm
          </label>
          <input
            id="confirm-name"
            className="input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
        </div>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy || typed.trim() !== flowName}
          >
            {busy ? 'Working...' : actionLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
