import { useSyncExternalStore } from 'react';

const query = matchMedia('(max-width: 767px)');
const subscribe = (listener: () => void) => {
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};

/** Vero sotto il punto `md` di Tailwind, già dal primo disegno. */
export const useIsMobile = (): boolean =>
  useSyncExternalStore(subscribe, () => query.matches);
