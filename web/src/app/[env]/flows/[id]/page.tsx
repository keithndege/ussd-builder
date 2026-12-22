'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { ConfirmNameDialog } from '@/components/ConfirmNameDialog';
import { Header } from '@/components/Header';
import { Icon } from '@/components/Icon';
import { IssuesPanel } from '@/components/IssuesPanel';
import { SimulatorPanel } from '@/components/SimulatorPanel';
import { Toast } from '@/components/Dialog';
import { VersionsPanel } from '@/components/VersionsPanel';
import { FlowWorkspace, type HistoryState, type WorkspaceHandle } from '@/components/FlowWorkspace';
import { api, ApiError } from '@/lib/api';
import type { Environment, FlowDetail, GraphIssues, ServerConfig, VersionSummary } from '@/lib/types';

export default function FlowEditorPage() {
  const params = useParams<{ env: string; id: string }>();
  const env: Environment | null = params.env === 'sandbox' || params.env === 'live' ? params.env : null;
  const [flow, setFlow] = useState<FlowDetail | null>(null);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!env) return;
    api.getFlow(env, params.id).then(setFlow, (e: Error) => setError(e.message));
    api.config().then(setConfig, () => undefined);
  }, [env, params.id]);

  if (!env || error) {
    return (
      <>
        <Header env={env ?? undefined} />
        <main className="page">
          <h1>Flow not found</h1>
          <p>{error ?? 'That address is not valid.'}</p>
          <Link className="btn" href={`/${env ?? 'sandbox'}`}>
            Back to flows
          </Link>
        </main>
      </>
    );
  }
  if (!flow) {
    return (
      <>
        <Header env={env} />
        <div className="loading">Loading flow...</div>
      </>
    );
  }
  return (
    <ReactFlowProvider>
      <Editor env={env} initialFlow={flow} config={config} />
    </ReactFlowProvider>
  );
}

type Drawer = 'test' | 'versions' | 'issues' | null;
type Dialog = { kind: 'promote' | 'rollback'; version: number } | { kind: 'delete' } | null;

function Editor({ env, initialFlow, config }: { env: Environment; initialFlow: FlowDetail; config: ServerConfig | null }) {
  const router = useRouter();
  const readOnly = env === 'live';
  const ref = useRef<WorkspaceHandle>(null);

  const [flow, setFlow] = useState(initialFlow);
  const [name, setName] = useState(initialFlow.name);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [issues, setIssues] = useState<GraphIssues | null>(null);
  const [activeNode, setActiveNode] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [history, setHistory] = useState<HistoryState>({ canUndo: false, canRedo: false });

  const say = useCallback((text: string, isError = false) => {
    setToast({ text, error: isError });
    window.setTimeout(() => setToast(null), 4500);
  }, []);

  const markDirty = useCallback(() => setDirty(true), []);

  const loadVersions = useCallback(async () => {
    try {
      setVersions(await api.versions(env, flow.id));
    } catch (e) {
      say((e as Error).message, true);
    }
  }, [env, flow.id, say]);

  const getGraph = useCallback(() => ref.current!.getGraph(), []);

  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (readOnly) return true;
    setBusy(true);
    try {
      const saved = await api.updateFlow(env, flow.id, { name: name.trim(), graph: getGraph() });
      setFlow(saved);
      setDirty(false);
      say('Draft saved.');
      return true;
    } catch (e) {
      say((e as Error).message, true);
      return false;
    } finally {
      setBusy(false);
    }
  }, [env, flow.id, getGraph, name, readOnly, say]);

  // Ctrl/Cmd+S saves, and leaving with unsaved changes asks first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty) void saveDraft();
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [dirty, saveDraft]);

  const check = async () => {
    setBusy(true);
    try {
      setIssues(await api.validate(getGraph()));
      setDrawer('issues');
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const openVersions = () => {
    setDrawer('versions');
    void loadVersions();
  };

  const saveVersion = async (note: string) => {
    if (dirty && !(await saveDraft())) return;
    setBusy(true);
    try {
      const v = await api.saveVersion(env, flow.id, note);
      say(`Saved as version ${v.version}.`);
      setFlow((f) => ({ ...f, currentVersion: v.version }));
      await loadVersions();
    } catch (e) {
      const err = e as ApiError;
      if (err.issues) {
        setIssues(err.issues);
        setDrawer('issues');
      }
      say(err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (version: number) => {
    setBusy(true);
    try {
      const v = await api.version(env, flow.id, version);
      ref.current?.loadGraph(v.graph);
      markDirty();
      say(`Version ${version} is on the canvas. Save the draft to keep it.`);
    } catch (e) {
      say((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="editor">
      <Header env={env} />
      <div className="toolbar">
        <Link className="btn btn-quiet btn-sm" href={`/${env}`}>
          All flows
        </Link>
        <input
          className="name-input"
          aria-label="Flow name"
          value={name}
          disabled={readOnly}
          onChange={(e) => {
            setName(e.target.value);
            markDirty();
          }}
        />
        {readOnly ? (
          <span className="chip chip-live">Live version {flow.currentVersion}</span>
        ) : (
          <span className="save-state">{dirty ? 'Unsaved changes' : 'Draft saved'}</span>
        )}
        <div className="header-spacer" />
        <button type="button" className="btn btn-sm" onClick={check} disabled={busy}>
          <Icon name="check" size={14} /> Check flow
        </button>
        {!readOnly && (
          <button type="button" className="btn btn-sm" onClick={() => setDrawer('test')}>
            <Icon name="play" size={14} /> Test
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={openVersions}>
          <Icon name="history" size={14} /> Versions
        </button>
        {!readOnly && (
          <>
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={() => ref.current?.undo()}
              disabled={!history.canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <Icon name="undo" size={14} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={() => ref.current?.redo()}
              disabled={!history.canRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
            >
              <Icon name="redo" size={14} />
            </button>
            <button type="button" className="btn btn-sm" onClick={() => ref.current?.tidy()} title="Lay the flow out left to right">
              <Icon name="layout" size={14} /> Tidy layout
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void saveDraft()} disabled={busy || !dirty}>
              Save draft
            </button>
            <button type="button" className="btn btn-sm btn-quiet btn-danger" onClick={() => setDialog({ kind: 'delete' })}>
              Delete
            </button>
          </>
        )}
      </div>

      <FlowWorkspace
        ref={ref}
        initialGraph={initialFlow.draft}
        readOnly={readOnly}
        activeNodeId={activeNode}
        onDirty={markDirty}
        onHistoryChange={setHistory}
        onNotice={say}
        connections={config?.connections}
      />

      {drawer === 'test' && !readOnly && (
        <SimulatorPanel
          flowId={flow.id}
          getGraph={getGraph}
          config={config}
          onActiveNode={setActiveNode}
          onClose={() => {
            setDrawer(null);
            setActiveNode(null);
          }}
        />
      )}
      {drawer === 'versions' && (
        <VersionsPanel
          env={env}
          versions={versions}
          dirty={dirty}
          busy={busy}
          onSaveVersion={(note) => void saveVersion(note)}
          onRestore={(v) => void restore(v)}
          onPromote={(version) => setDialog({ kind: 'promote', version })}
          onRollback={(version) => setDialog({ kind: 'rollback', version })}
          onClose={() => setDrawer(null)}
        />
      )}
      {drawer === 'issues' && issues && (
        <IssuesPanel issues={issues} onSelect={(id) => ref.current?.focusNode(id)} onClose={() => setDrawer(null)} />
      )}

      {dialog?.kind === 'promote' && (
        <ConfirmNameDialog
          title={`Promote version ${dialog.version} to Live`}
          lead="Real agents will use this version as soon as it is live. Make sure you tested it in the simulator first."
          flowName={flow.name}
          actionLabel="Promote to Live"
          onClose={() => setDialog(null)}
          onConfirm={async (typed) => {
            await api.promote(flow.id, { version: dialog.version, confirmName: typed });
            setDialog(null);
            say(`Version ${dialog.version} is now live.`);
          }}
        />
      )}
      {dialog?.kind === 'rollback' && (
        <ConfirmNameDialog
          title={`Roll back to version ${dialog.version}`}
          lead="This makes the older version the live one again. It is saved as a new version, so nothing is lost."
          flowName={flow.name}
          actionLabel="Roll back"
          onClose={() => setDialog(null)}
          onConfirm={async (typed) => {
            const updated = await api.rollback(flow.id, { version: dialog.version, confirmName: typed });
            setFlow(updated);
            ref.current?.loadGraph(updated.draft);
            setDialog(null);
            say(`Rolled back. Live is now version ${updated.currentVersion}.`);
            await loadVersions();
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmNameDialog
          title="Delete this flow"
          lead="The draft and all its saved Sandbox versions are deleted. Versions already promoted to Live are not affected."
          flowName={flow.name}
          actionLabel="Delete flow"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api.deleteFlow(env, flow.id);
            setDirty(false);
            router.push(`/${env}`);
          }}
        />
      )}

      <Toast message={toast?.text ?? null} error={toast?.error} />
    </div>
  );
}
