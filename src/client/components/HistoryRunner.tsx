import { useCallback, useEffect, useRef, useState } from 'react';
import { History } from 'lucide-react';
import type { HistoryStep } from '@domain/model';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { dateIt, movements } from '@/lib/format';
import { useStore } from '@/lib/store';

/**
 * Recupera lo storico della banca a piccoli passi, da qualunque sezione. Parte
 * da solo dopo l'autorizzazione e, se Cash si chiude, riprende alla riapertura.
 */
export function HistoryRunner() {
  const { accounts, automation, me, reload } = useStore();
  const running = useRef(false);
  const [error, setError] = useState<string>();
  const waiting = automation.bankAccounts.some(
    (item) =>
      item.historyPending &&
      automation.connections.some(
        (row) => row.id === item.connectionId && row.memberId === me.id,
      ),
  );

  const names = useRef(accounts);
  useEffect(() => {
    names.current = accounts;
  }, [accounts]);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setError(undefined);
    try {
      for (;;) {
        const step = await api<HistoryStep>('POST', '/bank/history', {});
        if (step.done) break;
        const { read } = step;
        if (!read) continue;
        const name = names.current.find(
          (item) => item.id === read.accountId,
        )?.name;
        toast.add({
          type: 'success',
          title: `Storico di «${name}» recuperato`,
          description: read.added
            ? `Aggiunti ${movements(read.added)}, dal ${dateIt(read.from)}.`
            : 'La banca non ha movimenti più vecchi di quelli già in Cash.',
          timeout: 0,
        });
        await reload();
      }
      await reload();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      running.current = false;
    }
  }, [reload]);

  useEffect(() => {
    if (waiting) void run();
  }, [waiting, run]);

  if (!waiting) return null;
  return (
    <div
      role="status"
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm md:mx-6 md:mt-6"
    >
      {error ? (
        <History aria-hidden="true" className="size-4 shrink-0" />
      ) : (
        <Spinner aria-hidden="true" className="size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1">
        {error
          ? `Lo storico non è ancora completo. ${error}`
          : 'Sto recuperando lo storico dalla banca. Puoi usare Cash, ma tienilo aperto.'}
      </span>
      {error ? (
        <Button variant="outline" size="sm" onClick={() => void run()}>
          Riprova
        </Button>
      ) : null}
    </div>
  );
}
