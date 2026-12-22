'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Header } from '@/components/Header';
import { ServiceCodesPanel } from '@/components/ServiceCodesPanel';
import { api } from '@/lib/api';
import type { Environment, FlowSummary, TemplateInfo } from '@/lib/types';

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });

export default function EnvDashboard() {
  const params = useParams<{ env: string }>();
  const env: Environment | null = params.env === 'sandbox' || params.env === 'live' ? params.env : null;
  const router = useRouter();

  const [flows, setFlows] = useState<FlowSummary[] | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!env) return;
    setFlows(null);
    setError(null);
    api.listFlows(env).then(setFlows, (e: Error) => setError(e.message));
    if (env === 'sandbox') api.templates().then(setTemplates, () => undefined);
  }, [env]);

  if (!env) {
    return (
      <>
        <Header />
        <main className="page">
          <h1>That page does not exist</h1>
          <p>
            Go to <Link href="/sandbox">Sandbox</Link> or <Link href="/live">Live</Link>.
          </p>
        </main>
      </>
    );
  }

  return (
    <>
      <Header env={env} />
      <main className="page">
        <div className="page-head">
          <div>
            <h1>{env === 'sandbox' ? 'Sandbox flows' : 'Live flows'}</h1>
            <p>
              {env === 'sandbox'
                ? 'Design a USSD flow, test it in the phone simulator, then promote a saved version to Live.'
                : 'These are the versions that have been promoted from Sandbox. You can look and roll back, but not edit.'}
            </p>
          </div>
          {env === 'sandbox' && (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              New flow
            </button>
          )}
        </div>

        {env === 'sandbox' &&
          templates.map((t) => (
            <section className="template-banner" key={t.key}>
              <div>
                <h2>{t.name}</h2>
                <p>{t.description}</p>
              </div>
              <Link className="btn" href={`/templates/${t.key}`}>
                View the journey
              </Link>
            </section>
          ))}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {!error && flows === null && <div className="loading">Loading flows...</div>}

        {flows && flows.length === 0 && (
          <div className="flow-list">
            <div className="empty">
              {env === 'sandbox' ? (
                <>
                  <h3>No flows yet</h3>
                  <p>Start from a blank canvas, or copy the existing USSD journey and change it.</p>
                  <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                    Create your first flow
                  </button>
                </>
              ) : (
                <>
                  <h3>Nothing is live yet</h3>
                  <p>Save a version in Sandbox, test it, then promote it. It will show up here.</p>
                  <Link className="btn btn-primary" href="/sandbox">
                    Go to Sandbox
                  </Link>
                </>
              )}
            </div>
          </div>
        )}

        {flows && flows.length > 0 && (
          <div className="flow-list">
            {flows.map((f) => (
              <Link className="flow-row" key={f.id} href={`/${env}/flows/${f.id}`}>
                <div>
                  <h3>{f.name}</h3>
                  {f.description && <p>{f.description}</p>}
                </div>
                <div>
                  {f.currentVersion > 0 ? (
                    <span className={`chip ${env === 'live' ? 'chip-live' : ''}`}>
                      {env === 'live' ? 'Live' : 'Saved'} version {f.currentVersion}
                    </span>
                  ) : (
                    <span className="chip chip-muted">Draft only</span>
                  )}
                </div>
                <div className="flow-meta">
                  {f.nodeCount} steps
                  <br />
                  Updated {fmt(f.updatedAt)}
                </div>
              </Link>
            ))}
          </div>
        )}

        {env === 'live' && flows && <ServiceCodesPanel flows={flows} />}
      </main>

      {creating && (
        <NewFlowDialog
          templates={templates}
          onClose={() => setCreating(false)}
          onCreated={(id) => router.push(`/sandbox/flows/${id}`)}
        />
      )}
    </>
  );
}

function NewFlowDialog({
  templates,
  onClose,
  onCreated,
}: {
  templates: TemplateInfo[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [templateKey, setTemplateKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const flow = await api.createFlow('sandbox', {
        name: name.trim(),
        description: description.trim() || undefined,
        templateKey: templateKey || undefined,
      });
      onCreated(flow.id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Dialog title="New flow" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="flow-name">Name</label>
          <input
            id="flow-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Farmer onboarding"
            required
            minLength={2}
            maxLength={120}
          />
        </div>
        <div className="field">
          <label htmlFor="flow-desc">Description (optional)</label>
          <input id="flow-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </div>
        <div className="field">
          <label htmlFor="flow-template">Start from</label>
          <select id="flow-template" className="select" value={templateKey} onChange={(e) => setTemplateKey(e.target.value)}>
            <option value="">A blank canvas</option>
            {templates.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
              </option>
            ))}
          </select>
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
          <button type="submit" className="btn btn-primary" disabled={busy || name.trim().length < 2}>
            {busy ? 'Creating...' : 'Create flow'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
