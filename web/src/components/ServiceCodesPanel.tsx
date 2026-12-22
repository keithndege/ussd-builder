'use client';

import { useCallback, useEffect, useState } from 'react';
import { useIsAdmin } from './AuthProvider';
import { ConfirmNameDialog } from './ConfirmNameDialog';
import { api } from '@/lib/api';
import type { FlowSummary, RuntimeStats, ServiceCodeLink } from '@/lib/types';

const CODE_PATTERN = /^\*[0-9*]{1,30}#$/;

/**
 * Live page: which Live flow answers each USSD code when Africa's Talking calls,
 * and how fast the runtime has been replying.
 */
export function ServiceCodesPanel({ flows }: { flows: FlowSummary[] }) {
  const [links, setLinks] = useState<ServiceCodeLink[] | null>(null);
  const [stats, setStats] = useState<RuntimeStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [flowId, setFlowId] = useState('');
  const [confirming, setConfirming] = useState<{ serviceCode: string; flow: FlowSummary } | null>(null);
  const isAdmin = useIsAdmin();

  const load = useCallback(() => {
    api.serviceCodes().then(setLinks, (e: Error) => setError(e.message));
    api.runtimeStats().then(setStats, () => undefined);
  }, []);
  useEffect(load, [load]);

  const live = flows.filter((f) => f.currentVersion > 0);
  const codeOk = CODE_PATTERN.test(code.trim());
  const chosen = live.find((f) => f.id === flowId);

  const remove = async (serviceCode: string) => {
    if (!window.confirm(`Stop answering ${serviceCode}? Agents who dial it will be told the service is not available.`)) return;
    try {
      setLinks(await api.removeServiceCode(serviceCode));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="codes-panel" aria-labelledby="codes-title">
      <h2 id="codes-title">USSD codes</h2>
      <p className="hint">
        When an agent dials a code, Africa&rsquo;s Talking calls this server and the flow linked here answers, at its
        current Live version. A session that has started keeps its version until it ends.
      </p>

      {stats && (
        <div className="runtime-status">
          <span className={`chip ${stats.callbackEnabled ? 'chip-live' : 'chip-muted'}`}>
            Callback {stats.callbackEnabled ? 'on' : 'off'}
          </span>
          <span className="chip chip-muted">Backend: {stats.backend}</span>
          {stats.requests > 0 ? (
            <span className="hint">
              Last {stats.requests} replies: average {stats.averageMs} ms, 95% within {stats.p95Ms} ms, slowest {stats.slowestMs} ms.
            </span>
          ) : (
            <span className="hint">No calls answered since the API started.</span>
          )}
          {!stats.callbackEnabled && (
            <span className="hint">Set USSD_CALLBACK_SECRET (24 characters or more) in api/.env to turn the callback on.</span>
          )}
        </div>
      )}

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      {links && links.length > 0 && (
        <div className="flow-list">
          {links.map((l) => (
            <div className="code-row" key={l.serviceCode}>
              <strong className="code">{l.serviceCode}</strong>
              <span>
                {l.flowName ? (
                  <>
                    {l.flowName} <span className="chip chip-live">Live version {l.currentVersion}</span>
                    {l.updatedBy && <small className="row-note">Linked by {l.updatedBy}</small>}
                  </>
                ) : (
                  <span className="error-text">The linked flow no longer exists</span>
                )}
              </span>
              {isAdmin && (
                <button type="button" className="btn btn-sm btn-quiet btn-danger" onClick={() => void remove(l.serviceCode)}>
                  Unlink
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {links && links.length === 0 && <p className="hint">No code is linked yet, so the runtime answers no one.</p>}

      {!isAdmin && <p className="hint">Only admins can link or unlink codes.</p>}
      {isAdmin && (
      <form
        className="code-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (codeOk && chosen) setConfirming({ serviceCode: code.trim(), flow: chosen });
        }}
      >
        <div className="field">
          <label htmlFor="code-input">USSD code</label>
          <input id="code-input" className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="*384*123#" />
        </div>
        <div className="field">
          <label htmlFor="code-flow">Answered by</label>
          <select id="code-flow" className="select" value={flowId} onChange={(e) => setFlowId(e.target.value)}>
            <option value="">Choose a Live flow</option>
            {live.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} (version {f.currentVersion})
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn-primary" disabled={!codeOk || !chosen}>
          Link code
        </button>
      </form>
      )}

      {confirming && (
        <ConfirmNameDialog
          title={`Answer ${confirming.serviceCode} with "${confirming.flow.name}"`}
          lead="Agents who dial this code will use this Live flow from their next session. Sessions already running are not affected."
          flowName={confirming.flow.name}
          actionLabel="Link code"
          onClose={() => setConfirming(null)}
          onConfirm={async (typed) => {
            setLinks(await api.setServiceCode({ serviceCode: confirming.serviceCode, flowId: confirming.flow.id, confirmName: typed }));
            setConfirming(null);
            setCode('');
            setFlowId('');
          }}
        />
      )}
    </section>
  );
}
