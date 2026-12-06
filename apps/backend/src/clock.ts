/**
 * The current time, injected into anything time-dependent (scheduler, device
 * state) so tests can use a fake clock. Never call Date.now() in that logic.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};
