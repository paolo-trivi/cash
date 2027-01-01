import { useEffect, useState } from 'react';
import {
  History,
  KeyRound,
  Link2,
  RefreshCw,
  TriangleAlert,
  Unlink,
} from 'lucide-react';
import {
  canReceive,
  type Account,
  type AccountInput,
  type BankAccount,
  type BankConnection,
} from '@domain/model';
import { Amount } from '@/components/Amount';
import { authorizeBank, BankWizard } from '@/components/BankWizard';
import { ChoiceField, ConfirmDialog } from '@/components/shared';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { dateIt, movements } from '@/lib/format';
import { navigate, useLocation } from '@/lib/router';
import { useStore } from '@/lib/store';

const RENEW_DAYS = 14;
const daysLeft = (connection: BankConnection) =>
  Math.floor((Date.parse(connection.validUntil) - Date.now()) / 86_400_000);
/** D1 scrive l'ora UTC senza fuso. */
const moment = (value: string) =>
  new Date(`${value.replace(' ', 'T')}Z`).toLocaleString('it-IT', {
    dateStyle: 'short',
    timeStyle: 'short',
  });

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

/** Avvisa quando una banca non si aggiorna più, sta per smettere o non torna. */
export function AutomationAlert() {
  const { accounts, automation } = useStore();
  const nameOf = useConnectionName();
  const problems = automation.connections.flatMap((item) => {
    if (item.lastError) return [`${nameOf(item)}: ${item.lastError}`];
    const left = daysLeft(item);
    return left < RENEW_DAYS
      ? [
          left < 0
            ? `${nameOf(item)}: l’autorizzazione è scaduta.`
            : `${nameOf(item)}: l’autorizzazione scade il ${dateIt(item.validUntil.slice(0, 10))}.`,
        ]
      : [];
  });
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
  if (!problems.length) return null;
  const failed = automation.connections.filter((item) => item.lastError);
  if (failed.length && failed.length < automation.connections.length)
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

/** Se il saldo di Cash è diverso da quello della banca, lo fa combaciare. */
function AlignBalance({ row }: { row: BankAccount }) {
  const { accounts, act } = useStore();
  const account = sameBalance(accounts, row);
  if (!account || account.balance === row.balance) return null;
  const difference = row.balance! - account.balance;
  const align = () => {
    const input: AccountInput = {
      name: account.name,
      kind: account.kind,
      bank: account.bank,
      ownerId: account.ownerId,
      openingBalance: account.openingBalance + difference,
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

export function AutomationCard() {
  const { accounts, automation, me, reload, act } = useStore();
  const nameOf = useConnectionName();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<BankConnection>();
  const [recovering, setRecovering] = useState<BankConnection>();
  const [wizard, setWizard] = useState<{ replaceKey?: boolean }>();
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>Aggiornamenti automatici</CardTitle>
        <CardDescription>
          Cash legge i nuovi movimenti di tutti quattro volte al giorno e le
          quotazioni ogni mattina. «Aggiorna ora» legge solo le tue banche.
          L’accesso alla banca è in sola lettura.
        </CardDescription>
        {mine || quoted ? (
          <CardAction>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void sync()}
            >
              <RefreshCw aria-hidden="true" />
              Aggiorna ora
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-5 divide-y [&>*:not(:last-child)]:pb-5">
        {automation.connections.map((connection) => {
          const name = nameOf(connection);
          return (
            <section key={connection.id} className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-48 flex-1">
                  <h3 className="font-medium">{name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {connection.lastSyncAt
                      ? `Aggiornata il ${moment(connection.lastSyncAt)}`
                      : 'Mai aggiornata'}{' '}
                    · autorizzata fino al{' '}
                    {dateIt(connection.validUntil.slice(0, 10))}
                  </p>
                  {connection.lastError ? (
                    <p role="alert" className="text-xs text-destructive">
                      {connection.lastError}
                    </p>
                  ) : null}
                </div>
                {missing(connection) ? (
                  <Button
                    size="sm"
                    disabled={busy || !automation.bankApp}
                    onClick={() => setRecovering(connection)}
                  >
                    <History aria-hidden="true" />
                    Recupera storico
                  </Button>
                ) : null}
                {connection.memberId === me.id ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !automation.bankApp}
                    onClick={() =>
                      void run(() =>
                        authorizeBank({ connectionId: connection.id }),
                      )
                    }
                  >
                    <Link2 aria-hidden="true" />
                    Rinnova
                  </Button>
                ) : null}
                {connection.memberId === me.id ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Scollega ${name}`}
                    disabled={busy}
                    onClick={() => setRemoving(connection)}
                  >
                    <Unlink aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              {automation.bankAccounts
                .filter((item) => item.connectionId === connection.id)
                .map((item) => (
                  <div
                    key={item.id}
                    className="grid items-end gap-3 sm:grid-cols-2"
                  >
                    {connection.memberId === me.id ? (
                      <ChoiceField
                        label={`${item.name}${item.kind === 'CARD' ? ' (carta)' : ''}`}
                        options={[
                          { value: '', label: 'Non importare' },
                          ...accounts
                            .filter(
                              (account) =>
                                account.id === item.accountId ||
                                (canReceive(item.kind, account.kind) &&
                                  (!account.ownerId ||
                                    account.ownerId === me.id) &&
                                  !automation.bankAccounts.some(
                                    (row) => row.accountId === account.id,
                                  )),
                            )
                            .map((account) => ({
                              value: account.id,
                              label: account.name,
                            })),
                        ]}
                        value={item.accountId ?? ''}
                        onChange={(value) =>
                          void act(
                            () =>
                              api('PUT', `/bank/accounts/${item.id}`, {
                                accountId: value || null,
                              }),
                            'Conto abbinato',
                          )
                        }
                      />
                    ) : (
                      <p className="text-sm">
                        {accounts.find(
                          (account) => account.id === item.accountId,
                        )?.name ?? `${item.name}: non importato`}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {!item.available ? (
                        'Non compreso nell’ultima autorizzazione.'
                      ) : item.balance === null ? (
                        'Saldo della banca non ancora letto.'
                      ) : (
                        <>
                          Per la banca <Amount cents={item.balance} /> al{' '}
                          {dateIt(item.balanceDate!)}
                          <AlignBalance row={item} />
                        </>
                      )}
                      {item.historyFrom ? (
                        <span className="block">
                          Storico recuperato dal {dateIt(item.historyFrom)}:{' '}
                          {item.historyAdded
                            ? `${movements(item.historyAdded)} in più.`
                            : 'la banca non ne ha di più vecchi.'}
                        </span>
                      ) : null}
                    </p>
                  </div>
                ))}
            </section>
          );
        })}
        <section className="flex flex-wrap items-center gap-2">
          <div className="min-w-48 flex-1">
            <h3 className="font-medium">
              {automation.connections.length
                ? 'Collega un’altra banca'
                : 'Collega la tua banca'}
            </h3>
            <p className="text-xs text-muted-foreground">
              {automation.bankAppDraft?.appId
                ? 'La registrazione è iniziata: manca l’attivazione.'
                : 'Ognuno collega i propri conti. Cash ti guida passo per passo.'}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => setWizard({})}
          >
            <Link2 aria-hidden="true" />
            {automation.bankAppDraft?.appId ? 'Riprendi' : 'Collega'}
          </Button>
        </section>
        {automation.canStoreKeys && automation.bankApp ? (
          <section className="flex flex-wrap items-center gap-2">
            <div className="min-w-48 flex-1">
              <h3 className="font-medium">La tua chiave di Enable Banking</h3>
              <p className="text-xs text-muted-foreground">
                {automation.bankApp === 'own'
                  ? 'Salvata e cifrata.'
                  : 'È nei segreti del Worker.'}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setWizard({ replaceKey: true })}
            >
              <KeyRound aria-hidden="true" />
              Cambia
            </Button>
            {automation.bankApp === 'own' &&
            !automation.connections.some((item) => item.memberId === me.id) ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void act(() => api('DELETE', '/bank/app'), 'Chiave eliminata')
                }
              >
                Elimina
              </Button>
            ) : null}
          </section>
        ) : null}
        {undecided.length ? (
          <p role="status" className="text-sm">
            Per non contare due volte le spese delle carte, modifica{' '}
            {undecided.map((item) => `«${item.name}»`).join(' e ')} e scegli il
            conto in «Addebito su».
          </p>
        ) : null}
        {automation.receiptsAddress ? (
          <section className="grid gap-1 text-sm">
            <h3 className="font-medium">Ricevute PayPal</h3>
            <p className="text-xs text-muted-foreground">
              {automation.lastReceiptAt
                ? `Ultima ricevuta letta il ${moment(automation.lastReceiptAt)}.`
                : 'Nessuna ricevuta ancora. In Gmail crea un filtro per le email di PayPal che le inoltri a questo indirizzo:'}
            </p>
            <code className="text-xs break-all select-all">
              {automation.receiptsAddress}
            </code>
            {automation.forwardingConfirmation ? (
              <a
                className="text-sm underline"
                href={automation.forwardingConfirmation}
                target="_blank"
                rel="noreferrer"
              >
                Conferma l’inoltro richiesto da Gmail
              </a>
            ) : null}
          </section>
        ) : null}
      </CardContent>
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
      {wizard ? (
        <BankWizard {...wizard} onClose={() => setWizard(undefined)} />
      ) : null}
    </Card>
  );
}
