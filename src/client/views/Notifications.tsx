import { useEffect, useState } from 'react';
import { Bell, BellOff, Send } from 'lucide-react';
import type { PushPrefs, PushState } from '@domain/model';
import { PageHeader } from '@/components/shared';
import { CheckField } from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { toast } from '@/components/ui/toast';
import {
  disablePush,
  enablePush,
  pushSupport,
  readPush,
  savePush,
  testPush,
} from '@/lib/push';

const DEFAULTS: PushPrefs = {
  due: true,
  increase: true,
  budget: true,
  bank: true,
  amounts: false,
};
const KINDS: [keyof PushPrefs, string][] = [
  ['due', 'Scadenze, tre giorni prima'],
  ['increase', 'Rincari delle spese fisse'],
  ['budget', 'Budget quasi finiti o superati'],
  ['bank', 'Banca da rinnovare'],
  ['amounts', 'Mostra gli importi, anche a telefono bloccato'],
];

export function Notifications() {
  const support = pushSupport();
  const [state, setState] = useState<PushState>();
  const [prefs, setPrefs] = useState(DEFAULTS);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (support !== 'ready') return;
    readPush().then(
      (next) => {
        setState(next);
        if (next.prefs) setPrefs(next.prefs);
      },
      (cause: Error) => setError(cause.message),
    );
  }, [support]);

  const active = Boolean(state?.prefs);
  const blocked = support === 'ready' && Notification.permission === 'denied';
  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      if (done) toast.add({ type: 'success', title: done });
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally {
      // Anche dopo un errore: l'attivazione può essere riuscita a metà.
      await readPush().then(setState, () => undefined);
      setBusy(false);
    }
  };
  const change = async (key: keyof PushPrefs, value: boolean) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    if (active && !(await run(() => savePush(next)))) setPrefs(prefs);
  };

  return (
    <>
      <PageHeader title="Notifiche" />
      <Card>
        <CardHeader>
          <CardTitle>Su questo dispositivo</CardTitle>
          <CardDescription>
            {support === 'install'
              ? 'Su iPhone e iPad le notifiche arrivano solo se Cash è nella schermata Home.'
              : support === 'unsupported'
                ? 'Questo browser non può ricevere notifiche. Su iPhone serve iOS 16.4 o successivo.'
                : blocked
                  ? 'Le notifiche di Cash sono bloccate. Riattivale nelle impostazioni del dispositivo o del browser, poi torna qui.'
                  : active
                    ? 'Attive. Cash scrive la mattina, e solo se c’è una novità.'
                    : 'Un avviso la mattina, solo quando c’è qualcosa da sapere. Si attivano su ogni telefono o computer.'}
          </CardDescription>
        </CardHeader>
        {support === 'install' ? (
          <CardContent>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>
                In Safari tocca <strong>Condividi</strong>, poi{' '}
                <strong>Aggiungi alla schermata Home</strong>.
              </li>
              <li>Apri Cash dalla nuova icona.</li>
              <li>
                Torna in <strong>Altro → Notifiche</strong> e tocca{' '}
                <strong>Attiva</strong>.
              </li>
            </ol>
          </CardContent>
        ) : support === 'ready' && !blocked ? (
          <CardContent className="grid gap-4">
            <div className="flex flex-wrap gap-2 max-md:*:flex-1">
              {active ? (
                <>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(testPush, 'Notifica inviata')}
                  >
                    <Send aria-hidden="true" />
                    Invia una prova
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(disablePush, 'Notifiche disattivate')
                    }
                  >
                    <BellOff aria-hidden="true" />
                    Disattiva
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy || !state}
                  onClick={() =>
                    void run(
                      () => enablePush(state!.publicKey, prefs),
                      'Notifiche attive',
                    )
                  }
                >
                  <Bell aria-hidden="true" />
                  Attiva
                </Button>
              )}
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </CardContent>
        ) : null}
      </Card>
      {support === 'ready' && !blocked ? (
        <Card>
          <CardHeader>
            <CardTitle>Cosa ricevere</CardTitle>
            <CardDescription>
              Scadenze e rincari riguardano i tuoi conti e quelli comuni.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <fieldset className="grid gap-4" disabled={busy}>
              <legend className="sr-only">Cosa ricevere</legend>
              {KINDS.map(([key, label]) => (
                <CheckField
                  key={key}
                  label={label}
                  checked={prefs[key]}
                  onChange={(value) => void change(key, value)}
                />
              ))}
            </fieldset>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
