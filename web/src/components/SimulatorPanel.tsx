'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { api, ApiError } from '@/lib/api';
import { maskValue } from '@/lib/graph';
import type { FlowGraph, ServerConfig } from '@/lib/types';

type Line = { from: 'system' | 'me'; text: string; ended?: boolean };

const strip = (response: string) => response.replace(/^(CON|END) /, '');

export function SimulatorPanel({
  flowId,
  getGraph,
  config,
  onActiveNode,
  onClose,
}: {
  flowId: string;
  getGraph: () => FlowGraph;
  config: ServerConfig | null;
  onActiveNode: (id: string | null) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'mock' | 'test-api'>('mock');
  const [lines, setLines] = useState<Line[]>([]);
  const [vars, setVars] = useState<Record<string, unknown>>({});
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const sessionRef = useRef<string | null>(null);
  const screenRef = useRef<HTMLDivElement>(null);

  const enabled = config?.simulatorEnabled ?? false;

  const endSession = useCallback(() => {
    const id = sessionRef.current;
    sessionRef.current = null;
    if (id) api.simEnd(id).catch(() => undefined);
  }, []);

  const start = useCallback(async () => {
    endSession();
    setBusy(true);
    setError(null);
    setEnded(false);
    setLines([]);
    onActiveNode(null);
    try {
      const step = await api.simStart({ flowId, graph: getGraph(), mode });
      sessionRef.current = step.ended ? null : step.sessionId;
      setLines([{ from: 'system', text: strip(step.response), ended: step.ended }]);
      setVars(step.vars);
      setEnded(step.ended);
      onActiveNode(step.activeNodeId);
    } catch (e) {
      const err = e as ApiError;
      const details = err.issues?.errors?.length ? ` ${err.issues.errors.map((i) => i.message).join(' ')}` : '';
      setError(`${err.message}${details}`);
    } finally {
      setBusy(false);
    }
  }, [endSession, flowId, getGraph, mode, onActiveNode]);

  // Start (or restart) whenever the panel opens or the mode changes.
  useEffect(() => {
    if (enabled) void start();
    return () => {
      endSession();
      onActiveNode(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode]);

  useEffect(() => {
    screenRef.current?.scrollTo({ top: screenRef.current.scrollHeight });
  }, [lines]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const id = sessionRef.current;
    const text = input.trim();
    if (!id || !text || busy) return;
    setInput('');
    setBusy(true);
    setError(null);
    setLines((l) => [...l, { from: 'me', text }]);
    try {
      const step = await api.simInput(id, text);
      if (step.ended) sessionRef.current = null;
      setLines((l) => [...l, { from: 'system', text: strip(step.response), ended: step.ended }]);
      setVars(step.vars);
      setEnded(step.ended);
      onActiveNode(step.activeNodeId);
    } catch (e) {
      setError((e as Error).message);
      sessionRef.current = null;
      setEnded(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="drawer" role="complementary" aria-label="Test this flow">
      <div className="drawer-head">
        <h2>Test this flow</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close test panel">
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="drawer-body">
        {!enabled ? (
          <div className="issue issue-warning">
            The simulator is off because this server is not running in test mode (USSD_ENV must be &quot;test&quot;).
          </div>
        ) : (
          <div className="phone">
            <div className="field">
              <span className="label">Backend answers come from</span>
              <div className="radio-row">
                <label>
                  <input type="radio" name="sim-mode" checked={mode === 'mock'} onChange={() => setMode('mock')} />
                  Mock replies
                </label>
                <label title={config?.testApiConfigured ? '' : 'Set AGENT_TEST_URL and AGENT_API_KEY in api/.env'}>
                  <input
                    type="radio"
                    name="sim-mode"
                    disabled={!config?.testApiConfigured}
                    checked={mode === 'test-api'}
                    onChange={() => setMode('test-api')}
                  />
                  Test API
                </label>
              </div>
              <span className="hint">
                {mode === 'mock'
                  ? 'Nothing leaves this computer. Each API step returns the mock result you set on it.'
                  : 'Calls your test backend. Never the production one.'}
              </span>
            </div>

            <div className="phone-screen" ref={screenRef} aria-live="polite">
              {lines.map((line, i) => (
                <div key={i} className={`bubble${line.from === 'me' ? ' bubble-me' : ''}${line.ended ? ' bubble-end' : ''}`}>
                  {line.text}
                </div>
              ))}
              {busy && lines.length === 0 && <div className="bubble">Starting...</div>}
              {ended && lines.length > 0 && <div className="hint">Session ended.</div>}
            </div>

            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}

            <form className="phone-input" onSubmit={send}>
              <input
                className="input"
                inputMode="text"
                autoComplete="off"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={ended ? 'Session ended' : 'Type your answer'}
                disabled={ended || busy || !sessionRef.current}
                aria-label="Your answer"
              />
              <button type="submit" className="btn btn-primary" disabled={ended || busy || !input.trim()}>
                Send
              </button>
            </form>
            <div style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-sm" onClick={() => void start()} disabled={busy}>
                Restart
              </button>
            </div>

            <details className="vars">
              <summary>Saved answers</summary>
              <dl>
                {Object.entries(vars)
                  .filter(([k]) => !k.endsWith('Item'))
                  .map(([k, v]) => (
                    <div key={k} style={{ display: 'contents' }}>
                      <dt>{k}</dt>
                      <dd>{maskValue(k, v)}</dd>
                    </div>
                  ))}
              </dl>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}
