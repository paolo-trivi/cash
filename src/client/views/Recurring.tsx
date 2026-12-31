import { useState } from 'react';
import { CalendarClock, Pencil, Plus, Trash2 } from 'lucide-react';
import { localDate, type Frequency } from '@domain/dates';
import type { Recurring, RecurringInput } from '@domain/model';
import { plainEuro } from '@domain/money';
import { categoryLabel } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { RecurringActions } from '@/components/RecurringActions';
import {
  CategoryField,
  ChoiceField,
  ConfirmDialog,
  EmptyState,
  FormDialog,
  PageHeader,
  TextField,
  useAccountOptions,
  useMemberOptions,
} from '@/components/shared';
import { CheckField, requireCents } from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { api } from '@/lib/api';
import { dateIt, FREQUENCY_LABELS } from '@/lib/format';
import { CategoryIcon } from '@/lib/icons';
import { useStore } from '@/lib/store';

function RecurringDialog({
  item,
  onClose,
}: {
  item?: Recurring;
  onClose: () => void;
}) {
  const { act, reload } = useStore();
  const memberOptions = useMemberOptions('Non indicato');
  const accounts = useAccountOptions(item?.accountId);
  const [direction, setDirection] = useState(
    item && item.amount > 0 ? 'income' : 'expense',
  );
  const [amount, setAmount] = useState(
    item ? plainEuro(Math.abs(item.amount)) : '',
  );
  const [description, setDescription] = useState(item?.description ?? '');
  const [accountId, setAccountId] = useState(
    item?.accountId ?? accounts[0]?.value ?? '',
  );
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? '');
  const [paidBy, setPaidBy] = useState(item?.paidBy ?? '');
  const [frequency, setFrequency] = useState<Frequency>(
    item?.frequency ?? 'monthly',
  );
  const [nextDate, setNextDate] = useState(item?.nextDate ?? localDate());
  const [active, setActive] = useState(item?.active ?? true);
  const [deleting, setDeleting] = useState(false);

  if (deleting && item)
    return (
      <ConfirmDialog
        title="Eliminare la scadenza?"
        description="I movimenti già registrati restano."
        confirmLabel="Elimina"
        onConfirm={() =>
          act(
            () => api('DELETE', `/recurring/${item.id}`),
            'Scadenza eliminata',
          )
        }
        onClose={onClose}
      />
    );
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
          notes: item?.notes ?? '',
        };
        if (item) await api('PUT', `/recurring/${item.id}`, input);
        else await api('POST', '/recurring', input);
        await reload();
      }}
      onClose={onClose}
      footer={
        item ? (
          <Button
            type="button"
            variant="destructive"
            className="sm:mr-auto"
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
      <TextField
        label="Descrizione"
        value={description}
        onChange={setDescription}
        maxLength={500}
        placeholder="Affitto, assicurazione, palestra…"
        required
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoiceField
          label="Tipo"
          options={[
            { value: 'expense', label: 'Uscita' },
            { value: 'income', label: 'Entrata' },
          ]}
          value={direction}
          onChange={setDirection}
        />
        <TextField
          label="Importo (€)"
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          placeholder="0,00"
          required
        />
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
      </div>
      <CheckField label="Attiva" checked={active} onChange={setActive} />
    </FormDialog>
  );
}

/** Quante volte l'anno cade ogni frequenza, per la media mensile. */
const PER_YEAR: Record<Frequency, number> = {
  weekly: 52,
  monthly: 12,
  bimonthly: 6,
  quarterly: 4,
  semiannual: 2,
  yearly: 1,
};

export function RecurringView() {
  const { accounts, categories, recurring } = useStore();
  const [dialog, setDialog] = useState<{ item?: Recurring }>();
  const today = localDate();
  const monthly = recurring
    .filter((item) => item.active && item.amount < 0)
    .reduce((sum, item) => sum - item.amount * PER_YEAR[item.frequency], 0);
  return (
    <>
      <PageHeader title="Scadenze">
        <Button variant="outline" onClick={() => setDialog({})}>
          <Plus aria-hidden="true" />
          Nuova scadenza
        </Button>
      </PageHeader>
      {recurring.length ? (
        <>
          <p className="text-sm text-muted-foreground">
            Spese ricorrenti: in media{' '}
            <Amount cents={Math.round(monthly / 12)} /> al mese.
          </p>
          <Card className="gap-0 py-0">
            <ul className="divide-y">
              {recurring.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-3"
                >
                  <span className="grid size-8 place-items-center rounded-lg bg-muted">
                    <CategoryIcon
                      categories={categories}
                      id={item.categoryId}
                    />
                  </span>
                  <span className="min-w-40 flex-1">
                    <span className="block font-medium">
                      {item.description}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {[
                        FREQUENCY_LABELS[item.frequency],
                        categoryLabel(categories, item.categoryId),
                        accounts.find((entry) => entry.id === item.accountId)
                          ?.name,
                      ].join(' · ')}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-medium tabular-nums">
                      <Amount cents={item.amount} plus />
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {!item.active
                        ? 'Sospesa'
                        : `${item.nextDate < today ? 'Scaduta il ' : ''}${dateIt(item.nextDate)}`}
                    </span>
                  </span>
                  {item.active ? <RecurringActions item={item} /> : null}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Modifica ${item.description}`}
                    onClick={() => setDialog({ item })}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        </>
      ) : (
        <EmptyState
          icon={CalendarClock}
          title="Nessuna scadenza"
          description="Aggiungi le spese fisse, come affitto, rate e abbonamenti: Cash ti ricorda quando cadono e le registra con un tocco."
        />
      )}
      {dialog ? (
        <RecurringDialog {...dialog} onClose={() => setDialog(undefined)} />
      ) : null}
    </>
  );
}
