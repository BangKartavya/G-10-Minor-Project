import type { ErcIssue } from '../../core/schematic/erc';

/** ERC results, recomputed live. Clicking an issue highlights and centres what it is about. */
export function ErcPanel({ issues, onPick }: { issues: ErcIssue[]; onPick: (issue: ErcIssue) => void }) {
  if (issues.length === 0) return <p className="ok">✓ No ERC errors or warnings.</p>;
  const errors = issues.filter((i) => i.severity === 'error').length;
  return (
    <div>
      <p className="muted">
        {errors} error{errors === 1 ? '' : 's'}, {issues.length - errors} warning{issues.length - errors === 1 ? '' : 's'}
      </p>
      <ul className="issues">
        {issues.map((issue, i) => (
          <li key={i}>
            <button className={`issue ${issue.severity}`} onClick={() => onPick(issue)} disabled={issue.targets.length === 0}>
              <span className="badge">{issue.severity === 'error' ? '●' : '▲'}</span>
              {issue.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
