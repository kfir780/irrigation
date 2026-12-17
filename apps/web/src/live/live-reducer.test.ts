import { expect, it } from 'vitest';
import { systemState } from '../testing/states.ts';
import { INITIAL_LIVE_STATE, liveReducer } from './live-reducer.ts';

it('is live once a state arrives, and shows the newest one', () => {
  const first = liveReducer(INITIAL_LIVE_STATE, { type: 'state', state: systemState() });
  expect(first).toEqual({ connection: 'live', system: systemState() });
  const offline = systemState({ online: false });
  expect(liveReducer(first, { type: 'state', state: offline }).system).toEqual(offline);
});

it('keeps the last state when the connection is lost, until a new state arrives', () => {
  const live = liveReducer(INITIAL_LIVE_STATE, { type: 'state', state: systemState() });
  const lost = liveReducer(live, { type: 'connection-lost' });
  expect(lost).toEqual({ connection: 'reconnecting', system: systemState() });
  expect(liveReducer(lost, { type: 'state', state: systemState() }).connection).toBe('live');
});
