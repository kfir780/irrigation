import Alert, { type AlertColor } from '@mui/material/Alert';
import type { LiveState } from '../live/live-reducer.ts';
import { strings } from '../text/strings.ts';

/** What the banner needs to know. */
type LiveStatus = Pick<LiveState, 'connection' | 'system'>;

interface Problem {
  readonly text: string;
  readonly severity: AlertColor;
  /** The taps on screen are the last known ones. */
  readonly outdated?: boolean;
}

/** The most important problem only. Without a connection, nothing else we know is certain. */
function findProblem({ connection, system }: LiveStatus): Problem | undefined {
  if (connection === 'reconnecting') {
    return { text: strings.reconnecting, severity: 'warning', outdated: true };
  }
  if (!system) return { text: strings.connecting, severity: 'info' };
  if (!system.online) return { text: strings.deviceOffline, severity: 'error', outdated: true };
  if (system.taps.length === 0) return { text: strings.checkingTaps, severity: 'info' };
  if (!system.active) return { text: strings.systemInactive, severity: 'warning' };
  if (!system.clockSynced) return { text: strings.clockNotSynced, severity: 'warning' };
  return undefined;
}

/** Says in words what is wrong. Shows nothing when all is well. */
export function StatusBanner({ live }: { readonly live: LiveStatus }) {
  const problem = findProblem(live);
  if (!problem) return null;
  const showsTaps = (live.system?.taps.length ?? 0) > 0;
  return (
    <Alert severity={problem.severity} role="status" sx={{ marginBlockEnd: 2, fontSize: '1rem' }}>
      {problem.text}
      {problem.outdated && showsTaps && <div>{strings.mayBeOutdated}</div>}
    </Alert>
  );
}
