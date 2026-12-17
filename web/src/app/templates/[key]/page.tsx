'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { Toast } from '@/components/Dialog';
import { FlowWorkspace } from '@/components/FlowWorkspace';
import { Header } from '@/components/Header';
import { Icon } from '@/components/Icon';
import { api, ApiError } from '@/lib/api';
import type { FlowGraph, TemplateInfo } from '@/lib/types';

export default function TemplatePage() {
  const params = useParams<{ key: string }>();
  const router = useRouter();
  const [template, setTemplate] = useState<(TemplateInfo & { graph: FlowGraph }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    api.template(params.key).then(setTemplate, (e: Error) => setError(e.message));
  }, [params.key]);

  const copyToSandbox = async () => {
    if (!template) return;
    setBusy(true);
    try {
      let created;
      try {
        created = await api.createFlow('sandbox', { name: template.name, description: template.description, templateKey: template.key });
      } catch (e) {
        // The name is taken: add a short suffix instead of failing.
        if ((e as ApiError).status !== 409) throw e;
        created = await api.createFlow('sandbox', {
          name: `${template.name} (copy ${Math.random().toString(36).slice(2, 5)})`,
          description: template.description,
          templateKey: template.key,
        });
      }
      router.push(`/sandbox/flows/${created.id}`);
    } catch (e) {
      setToast((e as Error).message);
      window.setTimeout(() => setToast(null), 4500);
      setBusy(false);
    }
  };

  if (error) {
    return (
      <>
        <Header />
        <main className="page">
          <h1>Template not found</h1>
          <p>{error}</p>
          <Link className="btn" href="/sandbox">
            Back to Sandbox
          </Link>
        </main>
      </>
    );
  }
  if (!template) {
    return (
      <>
        <Header />
        <div className="loading">Loading the journey...</div>
      </>
    );
  }

  return (
    <ReactFlowProvider>
      <div className="editor">
        <Header />
        <div className="toolbar">
          <Link className="btn btn-quiet btn-sm" href="/sandbox">
            All flows
          </Link>
          <h1 style={{ fontSize: 18, padding: '0 10px' }}>{template.name}</h1>
          <span className="chip chip-muted">Read-only template</span>
          <div className="header-spacer" />
          <button type="button" className="btn btn-sm" onClick={() => setNotes(true)}>
            <Icon name="warn" size={14} /> How this differs from index.js
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void copyToSandbox()} disabled={busy}>
            {busy ? 'Copying...' : 'Copy to Sandbox'}
          </button>
        </div>
        <FlowWorkspace initialGraph={template.graph} readOnly />
        {notes && (
          <div className="drawer" role="complementary" aria-label="Differences from index.js">
            <div className="drawer-head">
              <h2>Differences from index.js</h2>
              <button type="button" className="icon-btn" onClick={() => setNotes(false)} aria-label="Close notes">
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="drawer-body">
              <p className="inspector-empty" style={{ marginTop: 0 }}>
                This drawing follows your production code closely. These are the places where it simplifies something.
              </p>
              <ul className="notes">
                {template.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <Toast message={toast} error />
      </div>
    </ReactFlowProvider>
  );
}
