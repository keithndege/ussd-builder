'use client';

import { useEffect, useMemo, useState } from 'react';
import { Header } from '@/components/Header';
import { api } from '@/lib/api';
import type { FlowSummary, ReportSummary, SessionLogPage, SessionOutcome } from '@/lib/types';

const PERIODS = [7, 30, 90];

const OUTCOME_LABELS: Record<SessionOutcome, string> = {
  'in-progress': 'In progress',
  completed: 'Completed',
  dropped: 'Dropped',
  refused: 'Refused',
  error: 'Error',
  resumed: 'Resumed later',
};

const fmtDuration = (ms: number | null) => {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};

const fmtDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', timeZone: 'Africa/Nairobi' });

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });

export default function ReportsPage() {
  const [days, setDays] = useState(30);
  const [flowId, setFlowId] = useState('');
  const [outcome, setOutcome] = useState<SessionOutcome | ''>('');
  const [page, setPage] = useState(1);
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [sessions, setSessions] = useState<SessionLogPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listFlows('live').then(setFlows, () => undefined);
  }, []);

  useEffect(() => {
    setError(null);
    api.reportSummary({ days, flowId: flowId || undefined }).then(setSummary, (e: Error) => setError(e.message));
  }, [days, flowId]);

  useEffect(() => {
    api
      .reportSessions({ days, flowId: flowId || undefined, outcome: outcome || undefined, page })
      .then(setSessions, (e: Error) => setError(e.message));
  }, [days, flowId, outcome, page]);

  const total = summary ? Object.values(summary.totals).reduce((a, b) => a + b, 0) : 0;
  const pages = sessions ? Math.max(1, Math.ceil(sessions.total / sessions.pageSize)) : 1;

  return (
    <>
      <Header page="reports" />
      <main className="page">
        <div className="page-head">
          <div>
            <h1>Reports</h1>
            <p>
              Sessions answered by Live flows through Africa&rsquo;s Talking. No typed answers or full phone numbers are
              kept{summary ? `, and logs are deleted after ${summary.retentionDays} days` : ''}.
            </p>
          </div>
        </div>

        <div className="report-filters" role="group" aria-label="Filters">
          <div className="segmented" role="radiogroup" aria-label="Period">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={days === p}
                className={days === p ? 'on' : ''}
                onClick={() => {
                  setDays(p);
                  setPage(1);
                }}
              >
                {p} days
              </button>
            ))}
          </div>
          <select
            className="select"
            aria-label="Flow"
            value={flowId}
            onChange={(e) => {
              setFlowId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Live flows</option>
            {flows.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        {summary && (
          <>
            <div className="stat-row">
              <Stat label="Sessions" value={String(total)} />
              <Stat label="Completed" value={String(summary.totals.completed)} />
              <Stat label="Dropped" value={String(summary.totals.dropped)} />
              <Stat label="Average time (completed)" value={fmtDuration(summary.averageCompletedMs)} />
            </div>

            <div className="report-grid">
              <section className="report-card" aria-labelledby="per-day-title">
                <h2 id="per-day-title">Sessions per day</h2>
                <DayChart perDay={summary.perDay} />
              </section>

              <section className="report-card" aria-labelledby="drop-title">
                <h2 id="drop-title">Where agents drop off</h2>
                <p className="hint">The step a session was on when it stopped without an ending.</p>
                {summary.dropOff.length === 0 ? (
                  <p className="hint">No dropped sessions in this period.</p>
                ) : (
                  <ol className="rank-list">
                    {summary.dropOff.map((d) => (
                      <li key={d.label}>
                        <span className="rank-label">{d.label}</span>
                        <span className="rank-bar" aria-hidden="true">
                          <span style={{ width: `${(d.count / summary.dropOff[0].count) * 100}%` }} />
                        </span>
                        <span className="rank-value">{d.count}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </>
        )}

        <section className="report-card" aria-labelledby="list-title">
          <div className="report-card-head">
            <h2 id="list-title">Sessions</h2>
            <select
              className="select"
              aria-label="How the session ended"
              value={outcome}
              onChange={(e) => {
                setOutcome(e.target.value as SessionOutcome | '');
                setPage(1);
              }}
            >
              <option value="">Any ending</option>
              {(Object.keys(OUTCOME_LABELS) as SessionOutcome[]).map((o) => (
                <option key={o} value={o}>
                  {OUTCOME_LABELS[o]}
                </option>
              ))}
            </select>
          </div>
          {sessions && sessions.rows.length === 0 && <p className="hint">No sessions match.</p>}
          {sessions && sessions.rows.length > 0 && (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Started</th>
                      <th scope="col">Flow</th>
                      <th scope="col">Agent</th>
                      <th scope="col">Ending</th>
                      <th scope="col">Last step</th>
                      <th scope="col" className="num">
                        Screens
                      </th>
                      <th scope="col" className="num">
                        Time
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.rows.map((r) => (
                      <tr key={r.sessionId}>
                        <td>{fmtTime(r.startedAt)}</td>
                        <td>
                          {r.flowName || '—'}
                          {r.flowVersion ? <small> v{r.flowVersion}</small> : null}
                        </td>
                        <td>{r.phoneLast3 ? `…${r.phoneLast3}` : '—'}</td>
                        <td>
                          <span className={`chip outcome-${r.outcome}`}>{OUTCOME_LABELS[r.outcome]}</span>
                          {r.note && <small className="row-note">{r.note}</small>}
                        </td>
                        <td>{r.lastNodeLabel || '—'}</td>
                        <td className="num">{r.requests}</td>
                        <td className="num">{fmtDuration(r.durationMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="pager">
                <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <span>
                  Page {page} of {pages} ({sessions.total} sessions)
                </span>
                <button type="button" className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  Next
                </button>
              </div>
            </>
          )}
        </section>
      </main>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

/** One series: sessions per day. Hover (or focus) a bar for the day's numbers; a table view is one click away. */
function DayChart({ perDay }: { perDay: ReportSummary['perDay'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const max = useMemo(() => Math.max(1, ...perDay.map((d) => d.sessions)), [perDay]);
  // A few round gridlines, so the height can be read without a number on every bar.
  const step = max <= 5 ? 1 : Math.ceil(max / 4 / 5) * 5;
  const ticks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  const top = Math.max(max, ticks.at(-1)!);
  const labelEvery = Math.ceil(perDay.length / 8);

  if (asTable) {
    return (
      <>
        <div className="table-wrap chart-table">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">
                  Sessions
                </th>
                <th scope="col" className="num">
                  Completed
                </th>
                <th scope="col" className="num">
                  Dropped
                </th>
              </tr>
            </thead>
            <tbody>
              {perDay.map((d) => (
                <tr key={d.day}>
                  <td>{fmtDay(d.day)}</td>
                  <td className="num">{d.sessions}</td>
                  <td className="num">{d.completed}</td>
                  <td className="num">{d.dropped}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-sm btn-quiet" onClick={() => setAsTable(false)}>
          Show as chart
        </button>
      </>
    );
  }

  const d = hover != null ? perDay[hover] : null;
  return (
    <>
      <div className="day-chart" onMouseLeave={() => setHover(null)}>
        <div className="day-chart-plot">
          {ticks.map((t) => (
            <div className="gridline" key={t} style={{ bottom: `${(t / top) * 100}%` }}>
              <span>{t}</span>
            </div>
          ))}
          <div className="bars">
            {perDay.map((day, i) => (
              <button
                type="button"
                key={day.day}
                className={`bar-slot${hover === i ? ' on' : ''}`}
                aria-label={`${fmtDay(day.day)}: ${day.sessions} sessions, ${day.completed} completed, ${day.dropped} dropped`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <span className="bar" style={{ height: `${(day.sessions / top) * 100}%` }} />
              </button>
            ))}
          </div>
          {d && hover != null && (
            <div
              className="chart-tip"
              role="status"
              style={{ left: `${((hover + 0.5) / perDay.length) * 100}%` }}
            >
              <strong>{fmtDay(d.day)}</strong>
              <span>{d.sessions} sessions</span>
              <span>
                {d.completed} completed · {d.dropped} dropped
              </span>
            </div>
          )}
        </div>
        <div className="day-axis" aria-hidden="true">
          {perDay.map((day, i) => (
            // Counted back from today, so today is always labelled and labels never crowd each other.
            <span key={day.day}>{(perDay.length - 1 - i) % labelEvery === 0 ? fmtDay(day.day) : ''}</span>
          ))}
        </div>
      </div>
      <button type="button" className="btn btn-sm btn-quiet" onClick={() => setAsTable(true)}>
        Show as table
      </button>
    </>
  );
}
