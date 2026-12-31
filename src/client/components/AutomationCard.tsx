import { useEffect, useState } from 'react';
import { Link2, RefreshCw, TriangleAlert, Unlink } from 'lucide-react';
import type { BankConnection } from '@domain/model';
import { Amount } from '@/components/Amount';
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

/** Avvisa quando una banca non si aggiorna più o sta per smettere. */
export function AutomationAlert() {
  const { automation } = useStore();
  const problems = automation.connections.flatMap((item) => {
    if (item.lastError) return [`${item.bank}: ${item.lastError}`];
    const left = daysLeft(item);
    return left < RENEW_DAYS
      ? [
          left < 0
            ? `${item.bank}: l’autorizzazione è scaduta.`
            : `${item.bank}: l’autorizzazione scade il ${dateIt(item.validUntil.slice(0, 10))}.`,
        ]
      : [];
  });
  if (!problems.length) return null;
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

export function AutomationCard() {
  const { accounts, automation, reload, act } = useStore();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const banks = [
    ...new Set(
      accounts.flatMap((item) =>
        item.bank && !item.archived ? [item.bank] : [],
      ),
    ),
  ];
  const quoted = accounts.some((item) => item.isin && item.nominal);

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
  const connect = (bank: string) =>
    run(async () => {
      const account = accounts.find(
        (item) => item.bank === bank && !item.archived,
      )!;
      const { url } = await api<{ url: string }>('POST', '/bank/connect', {
        accountId: account.id,
      });
      window.location.assign(url);
    });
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
                : 'Nessun movimento nuovo',
            },
      );
    });

  if (!banks.length && !quoted && !automation.receiptsAddress) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Aggiornamenti automatici</CardTitle>
        <CardDescription>
          Ogni mattina Cash legge i nuovi movimenti e le quotazioni. L’accesso
          alla banca è in sola lettura.
        </CardDescription>
        {automation.connections.length || quoted ? (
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
        {banks.map((bank) => {
          const connection = automation.connections.find(
            (item) => item.bank === bank,
          );
          return (
            <section key={bank} className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-48 flex-1">
                  <h3 className="font-medium">{bank}</h3>
                  <p className="text-xs text-muted-foreground">
                    {connection
                      ? `${
                          connection.lastSyncAt
                            ? `Aggiornata il ${moment(connection.lastSyncAt)}`
                            : 'Mai aggiornata'
                        } · autorizzata fino al ${dateIt(connection.validUntil.slice(0, 10))}`
                      : automation.bankReady
                        ? 'Non collegata: i movimenti arrivano solo dagli estratti.'
                        : 'Mancano le chiavi di Enable Banking nel Worker.'}
                  </p>
                  {connection?.lastError ? (
                    <p role="alert" className="text-xs text-destructive">
                      {connection.lastError}
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !automation.bankReady}
                  onClick={() => void connect(bank)}
                >
                  <Link2 aria-hidden="true" />
                  {connection ? 'Rinnova' : 'Collega'}
                </Button>
                {connection ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Scollega ${bank}`}
                    disabled={busy}
                    onClick={() => setRemoving(bank)}
                  >
                    <Unlink aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              {automation.bankAccounts
                .filter((item) => item.bank === bank)
                .map((item) => (
                  <div
                    key={item.id}
                    className="grid items-end gap-3 sm:grid-cols-2"
                  >
                    <ChoiceField
                      label={`${item.name}${item.kind === 'CARD' ? ' (carta)' : ''}`}
                      options={[
                        { value: '', label: 'Non importare' },
                        ...accounts.map((account) => ({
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
                    <p className="text-xs text-muted-foreground">
                      {!item.available ? (
                        'Non compreso nell’ultima autorizzazione.'
                      ) : item.balance === null ? (
                        'Saldo della banca non ancora letto.'
                      ) : (
                        <>
                          Per la banca <Amount cents={item.balance} /> al{' '}
                          {dateIt(item.balanceDate!)}
                        </>
                      )}
                    </p>
                  </div>
                ))}
            </section>
          );
        })}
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
          title={`Scollegare ${removing}?`}
          description="I movimenti già importati restano. Per riprendere gli aggiornamenti dovrai autorizzare di nuovo la banca."
          confirmLabel="Scollega"
          onConfirm={() =>
            act(
              () =>
                api(
                  'DELETE',
                  `/bank/connections/${encodeURIComponent(removing)}`,
                ),
              'Banca scollegata',
            )
          }
          onClose={() => setRemoving(undefined)}
        />
      ) : null}
    </Card>
  );
}
