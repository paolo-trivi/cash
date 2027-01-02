import { useEffect, useState } from 'react';
import { cn } from 'cn';
import {
  dailyLate,
  HISTORY_DAYS,
  lostDays,
  skippedText,
  STALE_DAYS,
  staleDays,
} from '@domain/bank-health';
import {
  ArrowLeftRight,
  ChevronRight,
  CornerDownRight,
  CreditCard,
  History,
  KeyRound,
  Landmark,
  Link2,
  Plus,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { bankStatus } from '@domain/account-list';
import { localDate, shiftDays } from '@domain/dates';
import {
  canReceive,
  type Account,
  type AccountUpdate,
  type BankAccount,
  type BankConnection,
} from '@domain/model';
import { Amount } from '@/components/Amount';
import { authorizeBank } from '@/components/BankWizard';
import { ChoiceField, ConfirmDialog, FormDialog } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { dateIt, dateShort, movements } from '@/lib/format';
import { navigate, useLocation } from '@/lib/router';
import { useStore } from '@/lib/store';

const RENEW_DAYS = 14;
const daysLeft = (connection: BankConnection) =>
  Math.floor((Date.parse(connection.validUntil) - Date.now()) / 86_400_000);
/** «oggi alle 15:32». D1 scrive l'ora UTC senza fuso. */
function moment(value: string) {
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  const today = localDate();
  const day = localDate(date);
  const time = date.toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const when =
    day === today
      ? 'oggi'
      : day === shiftDays(today, -1)
        ? 'ieri'
        : `il ${dateShort(day, today)}`;
  return `${when} alle ${time}`;
}

/** Il nome dell'accesso, con la persona se nella stessa banca ce n'è più d'uno. */
function useConnectionName() {
  const { automation, members } = useStore();
  return ({ bank, memberId }: BankConnection) => {
    const shared =
      automation.connections.filter((item) => item.bank === bank).length > 1;
    const owner = members.find((item) => item.id === memberId)?.name;
    return shared && owner ? `${bank} di ${owner}` : bank;
  };
}

/** Il conto di Cash che dovrebbe avere lo stesso saldo della banca. */
const sameBalance = (accounts: Account[], row: BankAccount) => {
  const account = accounts.find((item) => item.id === row.accountId);
  return account &&
    row.balance !== null &&
    (account.kind === 'bank' || account.kind === 'savings')
    ? account
    : undefined;
};

/**
 * Da quanti giorni una banca non si legge, se sono abbastanza da dirlo. Un
 * aggiornamento può mancare senza un errore: la lettura non parte affatto.
 */
const stalledFor = (connection: BankConnection) => {
  const days = connection.lastSyncAt
    ? staleDays(connection.lastSyncAt, localDate())
    : 0;
  return days >= STALE_DAYS.at(-1)! ? days : 0;
};

/** Avvisa quando una banca non si aggiorna più, sta per smettere o non torna. */
export function AutomationAlert() {
  const { accounts, automation } = useStore();
  const nameOf = useConnectionName();
  const today = localDate();
  const problems = automation.connections.flatMap((item) => {
    if (item.lastError) return [`${nameOf(item)}: ${item.lastError}`];
    const left = daysLeft(item);
    if (left < RENEW_DAYS)
      return [
        left < 0
          ? `${nameOf(item)}: l’autorizzazione è scaduta.`
          : `${nameOf(item)}: l’autorizzazione scade il ${dateIt(item.validUntil.slice(0, 10))}.`,
      ];
    const still = stalledFor(item);
    return still
      ? [`${nameOf(item)}: non si aggiorna da ${still} giorni.`]
      : [];
  });
  // Chi legge banche e prezzi ogni mattina si è fermato del tutto.
  const automatic =
    automation.connections.length > 0 ||
    accounts.some((item) => item.isin && item.nominal && !item.archived);
  if (automatic && dailyLate(automation.dailyAt, new Date()))
    problems.push(
      `L’aggiornamento del mattino non parte dal ${dateIt(automation.dailyAt!.slice(0, 10))}: banche e prezzi possono essere vecchi.`,
    );
  // La banca non ridà i giorni più vecchi: vanno presi da un estratto conto.
  for (const row of automation.bankAccounts) {
    const account = accounts.find((item) => item.id === row.accountId);
    if (account && !account.archived && lostDays(row.syncedTo, today))
      problems.push(
        `«${account.name}»: la lettura è ferma dal ${dateIt(row.syncedTo!)} e la banca dà solo gli ultimi ${HISTORY_DAYS} giorni. Importa un estratto conto per i giorni che mancano.`,
      );
  }
  // È la prova che nulla è doppio o manca.
  for (const row of automation.bankAccounts) {
    const account = sameBalance(accounts, row);
    const connection = automation.connections.find(
      (item) => item.id === row.connectionId,
    );
    if (account && !connection?.lastError && account.balance !== row.balance)
      problems.push(
        `«${account.name}»: il saldo non coincide con quello della banca.`,
      );
  }
  if (!problems.length) {
    // Tutto a posto: si dice quando, così un dato vecchio si riconosce.
    const [oldest] = automation.connections
      .flatMap((item) => item.lastSyncAt ?? [])
      .toSorted();
    return oldest ? (
      <p className="text-xs text-muted-foreground">
        Banche lette {moment(oldest)}.
      </p>
    ) : null;
  }
  const failed = automation.connections.filter(
    (item) => item.lastError || stalledFor(item),
  );
  if (
    automation.connections.some((item) => item.lastError) &&
    failed.length < automation.connections.length
  )
    problems.push('Le altre banche sono aggiornate.');
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
    >
      <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{problems.join(' ')}</span>
      <Button variant="outline" size="sm" onClick={() => navigate('/conti')}>
        Vai ai conti
      </Button>
    </div>
  );
}

/**
 * I giroconti che Cash non ha unito da solo: non è un guasto, è una domanda.
 * Finché nessuno risponde, i due movimenti contano come un'entrata e un'uscita.
 */
export function TransferHintsAlert() {
  const { count, latest } = useStore().transferHints;
  if (!count || !latest) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
    >
      <ArrowLeftRight aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        {count === 1
          ? '1 giroconto da confermare'
          : `${count} giroconti da confermare`}
        : finché non decidi, contano come entrate e uscite.
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          navigate(
            `/movimenti?tipo=da-confermare&periodo=${latest.slice(0, 4)}`,
          )
        }
      >
        Controlla
      </Button>
    </div>
  );
}

/** Se il saldo di Cash è diverso da quello della banca, lo fa combaciare. */
function AlignBalance({ row }: { row: BankAccount }) {
  const { accounts, act } = useStore();
  const account = sameBalance(accounts, row);
  if (!account || account.balance === row.balance) return null;
  const difference = row.balance! - account.balance;
  const align = () => {
    const input: AccountUpdate = {
      name: account.name,
      kind: account.kind,
      bank: account.bank,
      ownerId: account.ownerId,
      balance: row.balance!,
      archived: account.archived,
      isin: account.isin,
      nominal: account.nominal,
      debitAccountId: account.debitAccountId,
    };
    return api('PUT', `/accounts/${account.id}`, input);
  };
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2">
      <span>
        In Cash <Amount cents={account.balance} />, differenza{' '}
        <Amount cents={difference} />.
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void act(align, 'Saldo allineato alla banca')}
      >
        Usa il saldo della banca
      </Button>
    </span>
  );
}

/** Che cosa c'è da fare per un collegamento, se c'è qualcosa. */
function problemOf(connection: BankConnection) {
  if (connection.lastError) return connection.lastError;
  const left = daysLeft(connection);
  if (left < 0) return 'L’autorizzazione è scaduta: va rinnovata.';
  if (left < RENEW_DAYS)
    return `L’autorizzazione scade il ${dateIt(connection.validUntil.slice(0, 10))}: va rinnovata.`;
  const still = stalledFor(connection);
  return still ? `Non si aggiorna da ${still} giorni.` : undefined;
}

/** Quante banche hanno un avviso qui sotto, fra i loro dati o nei saldi. */
function useBanksToCheck() {
  const { accounts, automation } = useStore();
  return automation.connections.filter(
    (connection) =>
      problemOf(connection) ||
      automation.bankAccounts.some((row) => {
        if (row.connectionId !== connection.id || !row.accountId) return false;
        const account = sameBalance(accounts, row);
        return (
          !row.available ||
          (account !== undefined && account.balance !== row.balance)
        );
      }),
  ).length;
}

/**
 * Una riga in cima a Conti: come stanno le banche. Porta alla sezione in fondo
 * o, se non ce n'è ancora nessuna, apre la procedura.
 */
export function BankStatus({
  onConnect,
  className,
}: {
  onConnect: () => void;
  className?: string;
}) {
  const { automation } = useStore();
  const { text, warning, connect } = bankStatus(
    automation.connections.length,
    useBanksToCheck(),
    Boolean(automation.bankAppDraft?.appId),
  );
  const Icon = warning ? TriangleAlert : Link2;
  const show = () => {
    const title = document.getElementById('banche');
    title?.scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth',
    });
    title?.focus({ preventScroll: true });
  };
  return (
    <button
      type="button"
      className={cn(
        'flex min-h-[2.75rem] items-center gap-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:bg-muted active:bg-muted',
        className,
      )}
      onClick={connect ? onConnect : show}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'size-4 shrink-0 text-muted-foreground',
          warning && 'text-destructive',
        )}
      />
      <span className="min-w-0 flex-1">
        {text}
        {warning ? (
          <span className="text-destructive"> · {warning}</span>
        ) : null}
      </span>
      {connect ? <span className="font-medium">Collega</span> : null}
      <ChevronRight
        aria-hidden="true"
        className="-mr-1 size-4 shrink-0 text-muted-foreground"
      />
    </button>
  );
}

/** Le parole del pulsante che apre la procedura, secondo a che punto si è. */
export function useConnectLabel() {
  const { automation, me } = useStore();
  if (automation.bankAppDraft?.appId)
    return 'Riprendi il collegamento della banca';
  return automation.connections.some((item) => item.memberId === me.id)
    ? 'Collega un’altra tua banca'
    : 'Collega la tua banca';
}

/** Sulla carta di un conto collegato: da dove arrivano i movimenti e quando. */
export function SourceNote({ account }: { account: Account }) {
  const { automation, members } = useStore();
  const row = automation.bankAccounts.find(
    (item) => item.accountId === account.id,
  );
  const connection = automation.connections.find(
    (item) => item.id === row?.connectionId,
  );
  if (!row || !connection) return null;
  const problem =
    !row.available || problemOf(connection) ? 'da controllare' : undefined;
  const owner = members.find((item) => item.id === connection.memberId)?.name;
  const Icon = problem ? TriangleAlert : Link2;
  return (
    <div className="mt-1 flex items-start gap-2 border-t border-current/15 pt-2 text-xs">
      <Icon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block">
          {connection.bank} · {row.name}
        </span>
        <span className="block">
          Accesso di {owner} ·{' '}
          {problem ??
            (connection.lastSyncAt
              ? `aggiornato ${moment(connection.lastSyncAt)}`
              : 'mai aggiornato')}
        </span>
      </span>
    </div>
  );
}

/** Sceglie in quale conto di Cash finiscono i movimenti di un conto della banca. */
function TargetDialog({
  row,
  bank,
  onClose,
}: {
  row: BankAccount;
  bank: string;
  onClose: () => void;
}) {
  const { accounts, automation, me, reload } = useStore();
  const [target, setTarget] = useState(row.accountId ?? '');
  const options = accounts.filter(
    (account) =>
      account.id === row.accountId ||
      (canReceive(row.kind, account.kind) &&
        (!account.ownerId || account.ownerId === me.id) &&
        !automation.bankAccounts.some((item) => item.accountId === account.id)),
  );
  return (
    <FormDialog
      title={row.name}
      description={`I movimenti che ${bank} registra qui finiscono nel conto di Cash che scegli.`}
      disabled={target === (row.accountId ?? '')}
      onSubmit={async () => {
        await api('PUT', `/bank/accounts/${row.id}`, {
          accountId: target || null,
        });
        await reload();
      }}
      onClose={onClose}
    >
      <ChoiceField
        label="Conto in Cash"
        options={[
          { value: '', label: 'Nessuno, non importare' },
          ...options.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        value={target}
        onChange={setTarget}
      />
      <p className="text-xs text-muted-foreground">
        Se manca quello giusto, crealo prima da Conti → Nuovo conto.
      </p>
    </FormDialog>
  );
}

/** Un conto della banca e, sotto, il conto di Cash a cui è agganciato. */
function BankRow({ row, onPick }: { row: BankAccount; onPick?: () => void }) {
  const { accounts } = useStore();
  const account = accounts.find((item) => item.id === row.accountId);
  const Icon = row.kind === 'CARD' ? CreditCard : Landmark;
  const content = (
    <>
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-5 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{row.name}</span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <CornerDownRight aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 truncate">
            {account ? (
              <>
                In Cash è <b className="text-foreground">{account.name}</b>
              </>
            ) : (
              'Non importato in Cash'
            )}
          </span>
        </span>
        {row.available ? null : (
          <span className="block text-xs text-destructive">
            Non compreso nell’ultima autorizzazione.
          </span>
        )}
        {account && skippedText(row.skipped) ? (
          <span className="block text-xs text-destructive">
            Nell’ultima lettura {skippedText(row.skipped)} Controlla il saldo
            con quello della banca.
          </span>
        ) : null}
      </span>
      {onPick ? (
        <span className="flex shrink-0 items-center self-center text-muted-foreground">
          {account ? null : 'Scegli'}
          <ChevronRight aria-hidden="true" className="size-4" />
        </span>
      ) : null}
    </>
  );
  const layout = 'flex w-full items-start gap-3 px-4 py-3 text-left';
  return (
    <li>
      {onPick ? (
        <button
          type="button"
          className={`${layout} outline-none hover:bg-muted/50 focus-visible:bg-muted`}
          onClick={onPick}
        >
          {content}
        </button>
      ) : (
        <div className={layout}>{content}</div>
      )}
      {sameBalance(accounts, row) &&
      sameBalance(accounts, row)!.balance !== row.balance ? (
        <div className="pr-4 pb-3 pl-12 text-xs text-muted-foreground">
          Per la banca <Amount cents={row.balance!} /> al{' '}
          {dateIt(row.balanceDate!)}.
          <AlignBalance row={row} />
        </div>
      ) : null}
    </li>
  );
}

/** Da spento un pulsante pieno pare ancora attivo, solo più chiaro: qui no. */
const OFF =
  'disabled:border-transparent disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100';

/** Le banche collegate: di chi sono, che cosa leggono e dove finisce in Cash. */
export function BankConnections({
  onConnect,
}: {
  /** Apre la procedura; `replaceKey` per registrare una chiave nuova. */
  onConnect: (options: { replaceKey?: boolean }) => void;
}) {
  const { accounts, automation, me, members, reload, act } = useStore();
  const nameOf = useConnectionName();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<BankConnection>();
  const [recovering, setRecovering] = useState<BankConnection>();
  const [picking, setPicking] = useState<BankAccount>();
  const connectLabel = useConnectLabel();
  /** Conti di cui la banca può dare altro, ma solo dopo un nuovo consenso. */
  const missing = (connection: BankConnection) =>
    connection.memberId === me.id &&
    automation.bankAccounts.some(
      (item) =>
        item.connectionId === connection.id &&
        item.available &&
        item.accountId &&
        !item.historyFrom &&
        !item.historyPending,
    );
  const active = accounts.filter((item) => !item.archived);
  // Con più carte, l'addebito mensile va assegnato a quella giusta.
  const cards = active.filter((item) => item.kind === 'card');
  const undecided =
    automation.connections.length && cards.length > 1
      ? cards.filter((item) => !item.debitAccountId)
      : [];
  const quoted = accounts.some((item) => item.isin && item.nominal);
  const mine = automation.connections.some((item) => item.memberId === me.id);

  // L'esito del consenso arriva nell'indirizzo, al ritorno dalla banca.
  useEffect(() => {
    const params = new URLSearchParams(location.split('?')[1]);
    const error = params.get('errore');
    if (error)
      toast.add({
        type: 'error',
        title: 'Banca non collegata',
        description: error,
      });
    else if (params.get('banca'))
      toast.add({ type: 'success', title: 'Banca collegata' });
    else return;
    history.replaceState(null, '', '/conti');
  }, [location]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      toast.add({
        type: 'error',
        title: 'Operazione non riuscita',
        description: (cause as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };
  const sync = () =>
    run(async () => {
      const { added, errors } = await api<{ added: number; errors: string[] }>(
        'POST',
        '/bank/sync',
        {},
      );
      await reload();
      toast.add(
        errors.length
          ? {
              type: 'error',
              title: 'Aggiornamento incompleto',
              description: errors.join(' '),
            }
          : {
              type: 'success',
              title: added
                ? `Aggiunti: ${movements(added)}`
                : mine
                  ? 'Nessun movimento nuovo'
                  : 'Quotazioni aggiornate',
            },
      );
    });

  // Prima le proprie: sono le uniche su cui si può agire.
  const connections = [...automation.connections].sort(
    (a, b) => Number(b.memberId === me.id) - Number(a.memberId === me.id),
  );
  const services =
    automation.receiptsAddress ||
    (automation.canStoreKeys && automation.bankApp);
  // Le stesse azioni sono già nel riquadro «Nessun conto».
  if (!accounts.length && !connections.length && !services) return null;
  return (
    <section aria-labelledby="banche" className="grid gap-3 md:gap-5">
      <div className="pt-2">
        <div className="flex min-h-[2.75rem] items-center gap-3">
          <h2
            id="banche"
            tabIndex={-1}
            className="min-w-0 flex-1 scroll-mt-[calc(var(--top-bar)+1rem)] text-lg font-semibold outline-none"
          >
            Banche collegate
          </h2>
          {mine || quoted ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void sync()}
            >
              <RefreshCw
                aria-hidden="true"
                className={cn(busy && 'animate-spin')}
              />
              Aggiorna ora
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {connections.length
            ? 'Si aggiornano da sole quattro volte al giorno. Cash può solo leggere, tramite Enable Banking.'
            : 'Collega la banca e i movimenti arrivano da soli. Cash può solo leggere.'}
        </p>
        {mine && !automation.bankApp ? (
          <p className="pt-1 text-sm">
            Per rinnovare completa prima la registrazione: tocca «{connectLabel}
            ».
          </p>
        ) : null}
      </div>
      <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 md:gap-5">
        {connections.map((connection) => {
          const own = connection.memberId === me.id;
          const problem = problemOf(connection);
          const owner = members.find(
            (item) => item.id === connection.memberId,
          )?.name;
          return (
            <Card key={connection.id} className="gap-0 py-0">
              <div className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold">{connection.bank}</h3>
                  <p className="text-muted-foreground">
                    {own ? 'Il tuo accesso' : `Accesso di ${owner}`}
                  </p>
                </div>
                <p className="shrink-0 text-right text-xs text-muted-foreground">
                  {connection.lastSyncAt ? (
                    <>
                      Aggiornata
                      <span className="block text-foreground">
                        {moment(connection.lastSyncAt)}
                      </span>
                    </>
                  ) : (
                    'Mai aggiornata'
                  )}
                </p>
              </div>
              {problem ? (
                <p
                  role="alert"
                  className="flex items-start gap-2 border-t px-4 py-3 text-destructive"
                >
                  <TriangleAlert
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span>
                    {problem}
                    {own ? '' : ` Può farlo solo ${owner}, dal suo accesso.`}
                  </span>
                </p>
              ) : null}
              <ul className="divide-y border-t">
                {automation.bankAccounts
                  .filter((item) => item.connectionId === connection.id)
                  .map((item) => (
                    <BankRow
                      key={item.id}
                      row={item}
                      {...(own ? { onPick: () => setPicking(item) } : {})}
                    />
                  ))}
              </ul>
              {missing(connection) ? (
                <div className="flex items-center gap-3 border-t px-4 py-2">
                  <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                    La banca può dare anche i movimenti più vecchi.
                  </p>
                  <Button
                    size="sm"
                    className={OFF}
                    disabled={busy || !automation.bankApp}
                    onClick={() => setRecovering(connection)}
                  >
                    <History aria-hidden="true" />
                    Recupera storico
                  </Button>
                </div>
              ) : null}
              <div className="flex items-center gap-2 border-t px-4 py-2">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  Autorizzata fino al{' '}
                  <span className="whitespace-nowrap">
                    {dateIt(connection.validUntil.slice(0, 10))}
                  </span>
                </p>
                {own ? (
                  <>
                    <Button
                      variant={problem ? 'default' : 'outline'}
                      size="sm"
                      className={OFF}
                      disabled={busy || !automation.bankApp}
                      onClick={() =>
                        void run(() =>
                          authorizeBank({ connectionId: connection.id }),
                        )
                      }
                    >
                      Rinnova
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setRemoving(connection)}
                    >
                      Scollega
                    </Button>
                  </>
                ) : null}
              </div>
            </Card>
          );
        })}
      </div>
      {undecided.length ? (
        <p role="status" className="text-sm">
          Per non contare due volte le spese delle carte, modifica{' '}
          {undecided.map((item) => `«${item.name}»`).join(' e ')} e scegli il
          conto in «Addebito su».
        </p>
      ) : null}

      <Button
        variant="outline"
        className="justify-self-start max-md:w-full"
        disabled={busy}
        onClick={() => onConnect({})}
      >
        <Plus aria-hidden="true" />
        {connectLabel}
      </Button>
      {services ? (
        <Card>
          <CardContent className="grid gap-4 divide-y [&>*:not(:last-child)]:pb-4">
            {automation.receiptsAddress ? (
              <section className="grid gap-1 text-sm">
                <h3 className="font-medium">Ricevute PayPal</h3>
                <p className="text-xs text-muted-foreground">
                  {automation.lastReceiptAt
                    ? `Ultima ricevuta letta il ${moment(automation.lastReceiptAt)}.`
                    : 'Nessuna ricevuta ancora. In Gmail crea un filtro per le email di PayPal che le inoltri a questo indirizzo:'}
                </p>
                {automation.receiptUnreadAt &&
                automation.receiptUnreadAt >
                  (automation.lastReceiptAt ?? '') ? (
                  <p className="text-xs text-destructive">
                    Una ricevuta arrivata {moment(automation.receiptUnreadAt)}{' '}
                    non si legge: PayPal può aver cambiato formato. Dai nome e
                    categoria a mano a quell’addebito.
                  </p>
                ) : null}
                <code className="text-xs break-all select-all">
                  {automation.receiptsAddress}
                </code>
                {automation.forwardingConfirmation ? (
                  <a
                    className="flex min-h-[2.75rem] items-center text-sm underline"
                    href={automation.forwardingConfirmation}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Conferma l’inoltro richiesto da Gmail
                  </a>
                ) : null}
              </section>
            ) : null}

            {automation.canStoreKeys && automation.bankApp ? (
              <section className="flex flex-wrap items-center gap-2">
                <div className="min-w-48 flex-1">
                  <h3 className="font-medium">
                    La tua chiave di Enable Banking
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {automation.bankApp === 'own'
                      ? 'Salvata e cifrata.'
                      : 'La conserva chi ha installato Cash, nelle impostazioni di Cloudflare.'}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => onConnect({ replaceKey: true })}
                >
                  <KeyRound aria-hidden="true" />
                  Cambia
                </Button>
                {automation.bankApp === 'own' &&
                !automation.connections.some(
                  (item) => item.memberId === me.id,
                ) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => api('DELETE', '/bank/app'),
                        'Chiave eliminata',
                      )
                    }
                  >
                    Elimina
                  </Button>
                ) : null}
              </section>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      {picking ? (
        <TargetDialog
          row={picking}
          bank={
            automation.connections.find(
              (item) => item.id === picking.connectionId,
            )!.bank
          }
          onClose={() => setPicking(undefined)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          title={`Scollegare ${nameOf(removing)}?`}
          description="I movimenti già importati restano. Per riprendere gli aggiornamenti dovrai autorizzare di nuovo la banca."
          confirmLabel="Scollega"
          onConfirm={() =>
            act(
              () => api('DELETE', `/bank/connections/${removing.id}`),
              'Banca scollegata',
            )
          }
          onClose={() => setRemoving(undefined)}
        />
      ) : null}
      {recovering ? (
        <ConfirmDialog
          title="Recuperare lo storico?"
          description="Cash chiede alla banca tutti i movimenti che conserva. Serve una nuova autorizzazione: ti portiamo sul sito della banca, che può chiederti due conferme. Al ritorno tieni Cash aperto per qualche minuto. I saldi di oggi e i movimenti che hai già restano uguali."
          confirmLabel="Vai alla banca"
          variant="default"
          onConfirm={() =>
            run(() => authorizeBank({ connectionId: recovering.id }))
          }
          onClose={() => setRecovering(undefined)}
        />
      ) : null}
    </section>
  );
}
