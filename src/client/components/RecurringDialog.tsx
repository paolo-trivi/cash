import { useState } from 'react';
import { cn } from 'cn';
import { Trash2 } from 'lucide-react';
import { localDate, type Frequency } from '@domain/dates';
import type { Recurring, RecurringCreate, RecurringInput } from '@domain/model';
import { plainEuro } from '@domain/money';
import {
  CategoryField,
  ChoiceField,
  ConfirmDialog,
  FormDialog,
  NotesField,
  TextField,
  useAccountOptions,
  useMemberOptions,
} from '@/components/shared';
import {
  BIG_AMOUNT,
  CheckField,
  DirectionField,
  requireCents,
} from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { amountProblem, descriptionProblem } from '@/lib/fields';
import {
  FREQUENCY_LABELS,
  reminderOptions,
  reminderValue,
  remindDaysOf,
} from '@/lib/format';
import { useStore } from '@/lib/store';

/** Crea una scadenza, anche da un pagamento già fatto, o la modifica. */
export function RecurringDialog({
  item,
  start = item,
  paid,
  onClose,
}: {
  item?: Recurring;
  /** I valori da cui partire per una scadenza nuova. */
  start?: Partial<RecurringInput>;
  /** Il movimento da cui nasce: resta nei conteggi. */
  paid?: string;
  onClose: () => void;
}) {
  const { act } = useStore();
  const memberOptions = useMemberOptions('Non indicato');
  const accounts = useAccountOptions(start?.accountId);
  const [direction, setDirection] = useState<'income' | 'expense'>(
    (start?.amount ?? 0) > 0 ? 'income' : 'expense',
  );
  const [amount, setAmount] = useState(
    start?.amount ? plainEuro(Math.abs(start.amount)) : '',
  );
  const [description, setDescription] = useState(start?.description ?? '');
  const [accountId, setAccountId] = useState(
    start?.accountId ?? accounts[0]?.value ?? '',
  );
  const [categoryId, setCategoryId] = useState(start?.categoryId ?? '');
  const [paidBy, setPaidBy] = useState(start?.paidBy ?? '');
  const [frequency, setFrequency] = useState<Frequency>(
    start?.frequency ?? 'monthly',
  );
  const [nextDate, setNextDate] = useState(start?.nextDate ?? localDate());
  const [active, setActive] = useState(start?.active ?? true);
  const [matchText, setMatchText] = useState(start?.matchText ?? '');
  const [variable, setVariable] = useState(start?.variable ?? false);
  const [lastDate, setLastDate] = useState(start?.lastDate ?? '');
  const [reminder, setReminder] = useState(
    start?.remindDays == null ? '' : String(start.remindDays),
  );
  const [notes, setNotes] = useState(start?.notes ?? '');
  const [deleting, setDeleting] = useState(false);
  // Uno per finestra: riprovare non crea una seconda scadenza.
  const [newId] = useState(() => crypto.randomUUID());

  const remove = (id: string) => api('DELETE', `/recurring/${id}`);

  return (
    <FormDialog
      title={item ? 'Modifica scadenza' : 'Nuova scadenza'}
      disabled={!accountId}
      onSubmit={async () => {
        const cents = requireCents(amount);
        const input: RecurringInput = {
          description,
          amount: direction === 'expense' ? -cents : cents,
          accountId,
          categoryId: categoryId || null,
          paidBy: paidBy || null,
          frequency,
          nextDate,
          active,
          notes,
          matchText: matchText.trim() || null,
          variable,
          lastDate: lastDate || null,
          remindDays: remindDaysOf(reminder),
        };
        if (item) await api('PUT', `/recurring/${item.id}`, input);
        else
          await api('POST', '/recurring', {
            ...input,
            id: newId,
          } satisfies RecurringCreate);
        if (paid)
          await api('POST', '/transactions/bulk', {
            action: 'exceptional',
            ids: [paid],
            exceptional: false,
            event: null,
          });
        await act(
          async () => {},
          item ? 'Scadenza aggiornata' : 'Scadenza aggiunta',
          // Nata da un pagamento ha cambiato anche quello: non basta eliminarla.
          item || paid
            ? undefined
            : { action: () => remove(newId), done: 'Scadenza eliminata' },
        );
      }}
      onClose={onClose}
      footer={
        item ? (
          <Button
            type="button"
            variant="destructive"
            className="md:mr-auto"
            onClick={() => setDeleting(true)}
          >
            <Trash2 aria-hidden="true" />
            Elimina
          </Button>
        ) : null
      }
    >
      {accounts.length ? null : (
        <p role="alert">Prima crea un conto nella sezione Conti.</p>
      )}
      {/* Prima gli stessi campi del nuovo movimento, nello stesso ordine. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DirectionField value={direction} onChange={setDirection} />
        <TextField
          label="Importo (€)"
          value={amount}
          onChange={setAmount}
          problem={amountProblem(amount)}
          inputMode="decimal"
          placeholder="0,00"
          required
          className={BIG_AMOUNT}
        />
        <div className="sm:col-span-2">
          <TextField
            label="Descrizione"
            value={description}
            onChange={setDescription}
            problem={descriptionProblem(description, 'Affitto')}
            maxLength={500}
            placeholder="Affitto, assicurazione, palestra…"
            required
          />
        </div>
        <ChoiceField
          label="Frequenza"
          options={Object.entries(FREQUENCY_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
          value={frequency}
          onChange={(value) => setFrequency(value as Frequency)}
        />
        <TextField
          label="Prossima scadenza"
          type="date"
          value={nextDate}
          onChange={setNextDate}
          required
        />
        <ChoiceField
          label="Conto"
          options={accounts}
          value={accountId}
          onChange={setAccountId}
        />
        <CategoryField value={categoryId} onChange={setCategoryId} />
        <ChoiceField
          label="Pagato da"
          options={memberOptions}
          value={paidBy}
          onChange={setPaidBy}
        />
        <TextField
          label="Finisce il (facoltativo)"
          description="Lascia vuoto se non ha una fine."
          type="date"
          value={lastDate}
          onChange={setLastDate}
        />
      </div>
      <TextField
        label="Nome nei movimenti (facoltativo)"
        description="Quando arriva un addebito con questo nome, Cash lo abbina da solo. Per più nomi usa la virgola."
        value={matchText}
        onChange={setMatchText}
        maxLength={200}
        placeholder="palestra demo"
      />
      <NotesField value={notes} onChange={setNotes} />
      <CheckField
        label="Importo variabile, come una bolletta"
        checked={variable}
        onChange={setVariable}
      />
      <CheckField label="Attiva" checked={active} onChange={setActive} />
      <div
        className={cn(
          'grid gap-3',
          !active && 'rounded-xl border border-primary/50 bg-primary/10 p-3',
        )}
      >
        {active ? null : (
          <p className="text-sm">
            Non conta più nelle previsioni e non risulta in ritardo. Vuoi che te
            la ricordi lo stesso?
          </p>
        )}
        <ChoiceField
          label="Promemoria"
          options={reminderOptions(active)}
          value={reminderValue(remindDaysOf(reminder), active)}
          onChange={setReminder}
        />
      </div>
      {deleting && item ? (
        <ConfirmDialog
          title="Eliminare la scadenza?"
          description="I movimenti già registrati restano."
          confirmLabel="Elimina"
          onConfirm={async () => {
            if (await act(() => remove(item.id), 'Scadenza eliminata'))
              onClose();
          }}
          onClose={() => setDeleting(false)}
        />
      ) : null}
    </FormDialog>
  );
}
