import { useEffect, useState } from 'react';
import type { DateRange } from '@domain/dates';
import type { Transaction } from '@domain/model';
import { api } from '@/lib/api';
import { covers } from '@/lib/movement-filter';
import { useStore } from '@/lib/store';

/**
 * I movimenti di un periodo qualunque, senza cambiare quello della Panoramica.
 * Se l'app li ha già non chiede nulla; altrimenti li legge, e li rilegge dopo
 * ogni modifica.
 */
export function useTransactionsIn(range: DateRange | undefined) {
  const { loaded, loadedRange } = useStore();
  const [own, setOwn] = useState<DateRange & { rows: Transaction[] }>();
  const [error, setError] = useState<Error>();
  const [attempt, setAttempt] = useState(0);
  const { from, to } = range ?? loadedRange;
  const inStore = covers(loadedRange, { from, to });
  useEffect(() => {
    if (inStore) return;
    let current = true;
    api<Transaction[]>('GET', `/transactions?from=${from}&to=${to}`).then(
      (rows) => {
        if (!current) return;
        setOwn({ from, to, rows });
        setError(undefined);
      },
      (cause: Error) => {
        if (current) setError(cause);
      },
    );
    return () => {
      current = false;
    };
  }, [inStore, from, to, loaded, attempt]);
  return {
    rows: inStore ? loaded : (own?.rows ?? []),
    ready: inStore || Boolean(own && covers(own, { from, to })),
    error: inStore ? undefined : error,
    retry: () => {
      setError(undefined);
      setAttempt((value) => value + 1);
    },
  };
}
