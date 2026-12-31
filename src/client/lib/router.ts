import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

const subscribe = (listener: () => void) => {
  if (!listeners.size) addEventListener('popstate', notify);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) removeEventListener('popstate', notify);
  };
};

export function navigate(to: string) {
  if (to !== location.pathname + location.search)
    history.pushState(null, '', to);
  scrollTo(0, 0);
  notify();
}

/** Percorso e parametri correnti, per esempio «/movimenti?categoria=casa». */
export const useLocation = (): string =>
  useSyncExternalStore(subscribe, () => location.pathname + location.search);
