import { useState } from 'react';
import { Check } from 'lucide-react';
import type { Recurring } from '@domain/model';
import { plainEuro } from '@domain/money';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { dateIt } from '@/lib/format';
import { useStore } from '@/lib/store';
import { FormDialog, TextField } from './shared';
import { requireCents } from './TransactionDialog';

/**
 * Registra la scadenza fra i movimenti, o la segna come già registrata.
 * `early`: manca ancora tempo, e il pulsante resta in secondo piano.
 */
export function RecurringActions({
  item,
  early,
}: {
  item: Recurring;
  early?: boolean;
}) {
  const { act, reload } = useStore();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  return (
    <>
      <Button
        size="sm"
        variant={early ? 'ghost' : 'outline'}
        // Senza bordo: il testo si allinea a quello della riga.
        className={early ? 'text-muted-foreground max-md:-ml-3' : undefined}
        aria-label={
          early
            ? `Registra in anticipo ${item.description}`
            : `Registra ${item.description}`
        }
        onClick={() => {
          setDate(item.nextDate);
          setAmount(plainEuro(Math.abs(item.amount)));
          setOpen(true);
        }}
      >
        {early ? null : <Check aria-hidden="true" />}
        {early ? 'Registra in anticipo' : 'Registra'}
      </Button>
      {open ? (
        <FormDialog
          title={`Registra «${item.description}»`}
          description={`Scadenza del ${dateIt(item.nextDate)}. Se il movimento c’è già, per esempio da un estratto conto, passa solo alla prossima scadenza.`}
          submitLabel="Aggiungi ai movimenti"
          onSubmit={async () => {
            const cents = requireCents(amount);
            await api('POST', `/recurring/${item.id}/confirm`, {
              dueDate: item.nextDate,
              date,
              amount: item.amount < 0 ? -cents : cents,
            });
            await reload();
          }}
          onClose={() => setOpen(false)}
          footer={
            <Button
              type="button"
              variant="ghost"
              className="md:mr-auto"
              onClick={() =>
                void act(
                  () =>
                    api('POST', `/recurring/${item.id}/skip`, {
                      dueDate: item.nextDate,
                    }),
                  'Scadenza aggiornata',
                ).then((ok) => ok && setOpen(false))
              }
            >
              C’è già
            </Button>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Data"
              type="date"
              value={date}
              onChange={setDate}
              required
            />
            <TextField
              label="Importo (€)"
              value={amount}
              onChange={setAmount}
              inputMode="decimal"
              required
            />
          </div>
        </FormDialog>
      ) : null}
    </>
  );
}
