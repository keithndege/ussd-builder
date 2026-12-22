'use client';

import { Icon } from './Icon';
import type { GraphIssue, GraphIssues } from '@/lib/types';

export function IssuesPanel({
  issues,
  onSelect,
  onClose,
}: {
  issues: GraphIssues;
  /** Called with the step a problem is about, so the canvas can select it and zoom to it. */
  onSelect: (nodeId: string) => void;
  onClose: () => void;
}) {
  const clean = issues.errors.length === 0 && issues.warnings.length === 0;

  const row = (issue: GraphIssue, kind: 'error' | 'warning', key: string) =>
    issue.nodeId ? (
      <button
        type="button"
        className={`issue issue-${kind} issue-link`}
        key={key}
        onClick={() => onSelect(issue.nodeId!)}
        title="Show this step on the canvas"
      >
        <Icon name="warn" /> <span>{issue.message}</span>
      </button>
    ) : (
      <div className={`issue issue-${kind}`} key={key}>
        <Icon name="warn" /> <span>{issue.message}</span>
      </div>
    );

  return (
    <div className="drawer" role="complementary" aria-label="Flow check">
      <div className="drawer-head">
        <h2>Flow check</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close flow check">
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="drawer-body">
        {clean && (
          <div className="issue issue-ok">
            <Icon name="check" /> No problems found. This flow is ready to test.
          </div>
        )}
        {!clean && <p className="hint">Click a problem to jump to its step.</p>}
        {issues.errors.length > 0 && <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Fix before saving a version</h3>}
        {issues.errors.map((issue, i) => row(issue, 'error', `e${i}`))}
        {issues.warnings.length > 0 && <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Worth a look</h3>}
        {issues.warnings.map((issue, i) => row(issue, 'warning', `w${i}`))}
      </div>
    </div>
  );
}
