import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { RotateCw } from 'lucide-react';
import { localDate } from '@domain/dates';
import type { Bootstrap, Transaction } from '@domain/model';
import { countedTransactions } from '@domain/summary';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { api, SessionExpired } from './api';

interface Store extends Bootstrap {
  /** Il mese scelto, «YYYY-MM»: determina anche l'anno caricato. */
  month: string;
  setMonth: (month: string) => void;
  year: number;
  /** Tutti i movimenti dell'anno scelto. */
  transactions: Transaction[];
  /** Solo quelli che contano nei totali. */
  counted: Transaction[];
  loading: boolean;
  reload: () => Promise<void>;
  /** Esegue una modifica, ricarica e avvisa; restituisce false se fallisce. */
  act: (action: () => Promise<unknown>, done: string) => Promise<boolean>;
}

const StoreContext = createContext<Store | null>(null);

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreProvider mancante.');
  return store;
}

const load = async (year: number) => {
  const [data, transactions] = await Promise.all([
    api<Bootstrap>('GET', '/bootstrap'),
    api<Transaction[]>(
      'GET',
      `/transactions?from=${year}-01-01&to=${year}-12-31`,
    ),
  ]);
  return { data, transactions, year };
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [state, setState] = useState<Awaited<ReturnType<typeof load>>>();
  const [error, setError] = useState<Error>();
  const year = Number(month.slice(0, 4));
  // Solo l'ultima richiesta partita può aggiornare la pagina.
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await load(year);
      if (request !== latest.current) return;
      setState(next);
      setError(undefined);
    } catch (cause) {
      if (request === latest.current) setError(cause as Error);
    }
  }, [year]);
  useEffect(() => void reload(), [reload]);

  const act = useCallback(
    async (action: () => Promise<unknown>, done: string) => {
      try {
        await action();
      } catch (cause) {
        toast.add({
          type: 'error',
          title: 'Operazione non riuscita',
          description: (cause as Error).message,
        });
        return false;
      }
      await reload();
      toast.add({ type: 'success', title: done });
      return true;
    },
    [reload],
  );

  const value = useMemo<Store | undefined>(() => {
    if (!state) return undefined;
    // Durante un cambio di anno non si mostrano i dati di quello precedente.
    const transactions = state.year === year ? state.transactions : [];
    return {
      ...state.data,
      month,
      setMonth,
      year,
      transactions,
      counted: countedTransactions(transactions, state.data.categories),
      loading: state.year !== year,
      reload,
      act,
    };
  }, [state, month, year, reload, act]);

  if (error)
    return (
      <div
        role="alert"
        className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <p>{error.message}</p>
        <Button
          onClick={() =>
            error instanceof SessionExpired ? location.reload() : void reload()
          }
        >
          <RotateCw aria-hidden="true" />
          {error instanceof SessionExpired ? 'Ricarica' : 'Riprova'}
        </Button>
      </div>
    );
  if (!value)
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner aria-label="Caricamento" className="size-6" />
      </div>
    );
  return <StoreContext value={value}>{children}</StoreContext>;
}
