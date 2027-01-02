import { tapParamsSchema, type TapId } from '@irrigation/contract';
import { useSyncExternalStore } from 'react';

// The screen is in the URL's hash (#/taps/3): real paths like /taps and /history belong to the API.

export type Route =
  | { readonly screen: 'home' }
  | { readonly screen: 'history' }
  | { readonly screen: 'tap'; readonly tapId: TapId };

export const HOME_HREF = '#/';
export const HISTORY_HREF = '#/history';

export function tapHref(tapId: TapId): string {
  return `#/taps/${String(tapId)}`;
}

/** An unknown hash is the home screen. */
export function parseRoute(hash: string): Route {
  if (hash === HISTORY_HREF) return { screen: 'history' };
  const id = /^#\/taps\/([^/]+)$/.exec(hash)?.[1];
  const params = tapParamsSchema.safeParse({ id });
  return params.success ? { screen: 'tap', tapId: params.data.id } : { screen: 'home' };
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}

/** The current screen. Links change it, and so does the phone's back button. */
export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, () => window.location.hash));
}
