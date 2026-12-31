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
import { LaunchIntro, LogoImages } from '@/components/Brand';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { api, newVersion, SessionExpired } from './api';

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
  reload: () => Promise<unknown>;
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

/** Al ritorno sull'app i dati si rileggono se hanno almeno questa età. */
const STALE_MS = 30_000;
/** Una ricarica automatica al minuto, per non entrare in un giro infinito. */
const RELOAD_KEY = 'cash:ricarica';

/** Ricarica la pagina, a meno che non si perda qualcosa che si sta scrivendo. */
function reloadPage() {
  const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
  const busy =
    document.querySelector('[role="dialog"], [role="alertdialog"]') ??
    document.activeElement?.closest('input, textarea, select');
  if (busy || Date.now() - last < 60_000) return;
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  location.reload();
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [state, setState] = useState<Awaited<ReturnType<typeof load>>>();
  const [error, setError] = useState<Error>();
  const year = Number(month.slice(0, 4));
  // Solo l'ultima richiesta partita può aggiornare la pagina.
  const latest = useRef(0);
  const loaded = useRef({ at: 0, month });

  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await load(year);
      if (request !== latest.current) return;
      loaded.current.at = Date.now();
      setState(next);
      setError(undefined);
    } catch (cause) {
      if (request !== latest.current) return;
      setError(cause as Error);
      return cause;
    }
  }, [year]);
  useEffect(() => void reload(), [reload]);

  // L'app aggiunta alla schermata Home resta aperta per giorni: quando torna
  // davanti rilegge i dati, passa al mese nuovo e prende l'eventuale versione
  // nuova. Se l'accesso è scaduto, ricaricando si torna all'accesso.
  useEffect(() => {
    const refresh = async () => {
      if (
        document.visibilityState !== 'visible' ||
        Date.now() - loaded.current.at < STALE_MS
      )
        return;
      const today = localDate().slice(0, 7);
      const before = loaded.current.month;
      if (today !== before) {
        loaded.current.month = today;
        setMonth((chosen) => (chosen === before ? today : chosen));
      }
      const cause = await reload();
      if (cause instanceof SessionExpired || (!cause && (await newVersion())))
        reloadPage();
    };
    const listener = () => void refresh();
    document.addEventListener('visibilitychange', listener);
    window.addEventListener('pageshow', listener);
    window.addEventListener('online', listener);
    return () => {
      document.removeEventListener('visibilitychange', listener);
      window.removeEventListener('pageshow', listener);
      window.removeEventListener('online', listener);
    };
  }, [reload]);

  const act = useCallback(
    async (action: () => Promise<unknown>, done: string) => {
      try {
        await action();
      } catch (cause) {
        if (cause instanceof SessionExpired) setError(cause);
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

  const expired = error instanceof SessionExpired;
  const retry = (
    <Button onClick={() => (expired ? location.reload() : void reload())}>
      <RotateCw aria-hidden="true" />
      {expired ? 'Entra di nuovo' : 'Riprova'}
    </Button>
  );
  return (
    <>
      <LaunchIntro ready={Boolean(value ?? error)} />
      {value ? (
        <StoreContext value={value}>{children}</StoreContext>
      ) : error ? (
        <div
          role="alert"
          className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 p-6 text-center"
        >
          <span aria-hidden="true" className="mb-2 size-20">
            <LogoImages />
          </span>
          <p>{error.message}</p>
          {retry}
        </div>
      ) : null}
      {error && value ? (
        // I dati già letti restano visibili: si avvisa soltanto.
        <div
          role="alert"
          className="fixed inset-x-4 bottom-4 z-40 max-md:bottom-[calc(var(--tab-bar)+0.75rem)] mx-auto flex max-w-md items-center gap-3 rounded-2xl border bg-popover p-3 text-sm shadow-lg"
        >
          <p className="min-w-0 flex-1">{error.message}</p>
          {retry}
        </div>
      ) : null}
    </>
  );
}
