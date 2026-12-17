'use client';

import { Icon } from './Icon';
import type { GraphIssues } from '@/lib/types';

export function IssuesPanel({ issues, onClose }: { issues: GraphIssues; onClose: () => void }) {
  const clean = issues.errors.length === 0 && issues.warnings.length === 0;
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
        {issues.errors.length > 0 && <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Fix before saving a version</h3>}
        {issues.errors.map((text, i) => (
          <div className="issue issue-error" key={`e${i}`}>
            <Icon name="warn" /> <span>{text}</span>
          </div>
        ))}
        {issues.warnings.length > 0 && <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Worth a look</h3>}
        {issues.warnings.map((text, i) => (
          <div className="issue issue-warning" key={`w${i}`}>
            <Icon name="warn" /> <span>{text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
