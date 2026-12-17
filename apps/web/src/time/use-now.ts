import { useEffect, useState } from 'react';

export const NOW_REFRESH_MS = 10_000;

/** The current time, refreshed often enough to show minutes. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, NOW_REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}
