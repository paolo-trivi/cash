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
import { type DateRange, localDate } from '@domain/dates';
import type { Bootstrap, Transaction } from '@domain/model';
import { FAMILY, inScope, type Scope } from '@domain/owners';
import {
  type Period,
  periodMonth,
  periodRange,
  shiftPeriod,
} from '@domain/periods';
import { countedTransactions, inRange } from '@domain/summary';
import { LaunchIntro, LogoImages } from '@/components/Brand';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { api, ApiError, newVersion, SessionExpired } from './api';
import { startupError } from './startup';
import { currentScope, readView, saveView } from './view';

interface Store extends Bootstrap {
  /** Il periodo della Panoramica: un mese, un anno o due date. */
  period: Period;
  setPeriod: (period: Period) => void;
  /** Il mese «YYYY-MM» e l'anno delle sezioni che ne mostrano uno solo. */
  month: string;
  year: number;
  /** La vista: di chi sono i conti da guardare, in tutta l'app. */
  scope: Scope;
  setScope: (scope: Scope) => void;
  /** I movimenti letti: almeno l'anno, il periodo e quello prima. */
  loaded: Transaction[];
  /** Da che giorno a che giorno `loaded` è completo. */
  loadedRange: DateRange;
  /** Tutti i movimenti dell'anno scelto. */
  transactions: Transaction[];
  /** Solo quelli che contano nei totali della famiglia. */
  counted: Transaction[];
  loading: boolean;
  reload: () => Promise<unknown>;
  /** Esegue una modifica, ricarica e avvisa; restituisce false se fallisce. */
  act: Act;
}

/** Con `undo` l'avviso ha un pulsante «Annulla» per alcuni secondi. */
type Act = (
  action: () => Promise<unknown>,
  done: string,
  undo?: { action: () => Promise<unknown>; done: string },
) => Promise<boolean>;

/** Il tempo di leggere l'avviso e decidere. */
const UNDO_MS = 8_000;

const StoreContext = createContext<Store | null>(null);

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreProvider mancante.');
  return store;
}

const load = async (from: string, to: string) => {
  const [data, transactions] = await Promise.all([
    api<Bootstrap>('GET', '/bootstrap'),
    api<Transaction[]>('GET', `/transactions?from=${from}&to=${to}`),
  ]);
  return { data, transactions, from, to };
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
  const [period, setPeriod] = useState(() => localDate().slice(0, 7));
  // Finché non si sceglie, vale la vista preferita del proprio profilo.
  const [view, setView] = useState(() => readView(localDate()));
  useEffect(() => saveView(view), [view]);
  const [state, setState] = useState<Awaited<ReturnType<typeof load>>>();
  const [error, setError] = useState<Error>();
  // Anni interi, per non rileggere a ogni mese. Il periodo prima serve ai
  // confronti: quello di gennaio sta nell'anno precedente.
  const from = `${periodRange(shiftPeriod(period, -1)).from.slice(0, 4)}-01-01`;
  const to = `${periodRange(period).to.slice(0, 4)}-12-31`;
  // Passando a un anno non ancora letto, o se la lettura fallisce, a schermo
  // resta il periodo di prima con i suoi numeri veri: mai «0 €» provvisori.
  const ready = Boolean(state && state.from <= from && state.to >= to);
  const [shown, setShown] = useState(period);
  if (ready && shown !== period) setShown(period);
  const current = ready ? period : shown;
  const month = periodMonth(current, localDate());
  const year = Number(month.slice(0, 4));
  // Solo l'ultima richiesta partita può aggiornare la pagina.
  const latest = useRef(0);
  const loaded = useRef({ at: 0, month, day: localDate() });

  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await load(from, to);
      if (request !== latest.current) return;
      loaded.current.at = Date.now();
      setState(next);
      setError(undefined);
    } catch (cause) {
      if (request !== latest.current) return;
      setError(cause as Error);
      return cause;
    }
  }, [from, to]);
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
      const day = localDate();
      const today = day.slice(0, 7);
      if (day !== loaded.current.day) {
        // Un giorno nuovo comincia dalla vista preferita, come all'apertura.
        loaded.current.day = day;
        setView(undefined);
      }
      const before = loaded.current.month;
      if (today !== before) {
        loaded.current.month = today;
        setPeriod((chosen) => (chosen === before ? today : chosen));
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

  // «Annulla» si preme dopo: nel frattempo il periodo può essere cambiato.
  const latestAct = useRef<Act>(undefined);
  const act = useCallback<Act>(
    async (action, done, undo) => {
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
      const id = toast.add({
        type: 'success',
        title: done,
        ...(undo
          ? {
              timeout: UNDO_MS,
              actionProps: {
                children: 'Annulla',
                onClick: () => {
                  // Subito via: un secondo tocco non deve ripeterlo.
                  toast.close(id);
                  void latestAct.current?.(undo.action, undo.done);
                },
              },
            }
          : {}),
      });
      return true;
    },
    [reload],
  );
  useEffect(() => {
    latestAct.current = act;
  }, [act]);

  const value = useMemo<Store | undefined>(() => {
    if (!state) return undefined;
    const loading = !ready;
    const loaded = state.transactions;
    const transactions = inRange(loaded, periodRange(String(year)));
    const family = new Set(
      inScope(state.data.accounts, FAMILY).map((item) => item.id),
    );
    const { me, accounts, members } = state.data;
    return {
      ...state.data,
      period: current,
      setPeriod,
      month,
      year,
      scope: currentScope(view, me, accounts, members),
      setScope: (scope) =>
        setView({ scope, memberId: me.id, day: localDate() }),
      loaded,
      loadedRange: { from: state.from, to: state.to },
      transactions,
      counted: countedTransactions(
        transactions.filter((item) => family.has(item.accountId)),
        state.data.categories,
      ),
      loading,
      reload,
      act,
    };
  }, [state, current, ready, month, year, view, reload, act]);

  const expired = error instanceof SessionExpired;
  const [retrying, setRetrying] = useState(false);
  const retry = (
    <Button
      disabled={retrying}
      onClick={() => {
        if (expired) return location.reload();
        setRetrying(true);
        void reload().finally(() => setRetrying(false));
      }}
    >
      {retrying ? <Spinner /> : <RotateCw aria-hidden="true" />}
      {expired ? 'Entra di nuovo' : retrying ? 'Riprovo…' : 'Riprova'}
    </Button>
  );
  const status = expired
    ? 401
    : error instanceof ApiError
      ? error.status
      : undefined;
  const failure =
    error && !value ? startupError(error.message, status) : undefined;
  return (
    <>
      <LaunchIntro ready={Boolean(value ?? error)} />
      {value ? (
        <StoreContext value={value}>{children}</StoreContext>
      ) : failure ? (
        <div
          role="alert"
          className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 p-6 text-center"
        >
          <span aria-hidden="true" className="mb-2 size-20">
            <LogoImages />
          </span>
          <div className="grid gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-balance">
              {failure.title}
            </h1>
            <p className="text-balance break-words text-muted-foreground">
              {failure.hint}
            </p>
          </div>
          {retry}
          {/* Chi è entrato con l'indirizzo sbagliato resterebbe fermo qui. */}
          {status === 403 ? (
            <a
              className="grid min-h-[2.75rem] place-items-center text-sm underline"
              href="/cdn-cgi/access/logout"
            >
              Entra con un altro indirizzo
            </a>
          ) : null}
          {failure.detail ? (
            <p className="mt-2 text-xs break-words text-muted-foreground">
              {failure.detail}
            </p>
          ) : null}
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
