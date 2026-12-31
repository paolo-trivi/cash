import { useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { localDate, shiftDays, type Frequency } from '@domain/dates';
import type { Recurring, RecurringInput, Suggestion } from '@domain/model';
import { plainEuro } from '@domain/money';
import { isLate, yearlyAmount } from '@domain/recurring';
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
import { StatCard, StatGroup } from '@/components/StatCard';
import { CheckField, requireCents } from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { api } from '@/lib/api';
import { dateIt, FREQUENCY_LABELS } from '@/lib/format';
import { CategoryIcon, CategoryTag } from '@/lib/icons';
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
  const [matchText, setMatchText] = useState(item?.matchText ?? '');
  const [variable, setVariable] = useState(item?.variable ?? false);
  const [lastDate, setLastDate] = useState(item?.lastDate ?? '');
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
          matchText: matchText.trim() || null,
          variable,
          lastDate: lastDate || null,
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
        <TextField
          label="Ultima scadenza (facoltativa)"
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
      <CheckField
        label="Importo variabile, come una bolletta"
        checked={variable}
        onChange={setVariable}
      />
      <CheckField label="Attiva" checked={active} onChange={setActive} />
    </FormDialog>
  );
}

/** Un aumento resta segnalato per tre mesi. */
const NEWS_DAYS = 90;

function Suggestions({ items }: { items: Suggestion[] }) {
  const { act, categories } = useStore();
  if (!items.length) return null;
  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>Trovate nei movimenti</CardTitle>
        <CardDescription>
          Pagamenti che si ripetono. Se ne scarti uno, Cash non lo ripropone.
        </CardDescription>
      </CardHeader>
      <ul className="divide-y">
        {items.map((item) => {
          const path = `/suggestions/${encodeURIComponent(item.merchant)}`;
          return (
            <li
              key={item.merchant}
              className="flex flex-wrap items-center gap-3 px-4 py-3"
            >
              <span className="min-w-40 flex-1">
                <span className="block font-medium">{item.description}</span>
                <span className="block text-xs text-muted-foreground">
                  {[
                    FREQUENCY_LABELS[item.frequency],
                    `${item.payments} pagamenti`,
                    categoryLabel(categories, item.categoryId),
                  ].join(' · ')}
                </span>
              </span>
              <span className="font-medium tabular-nums">
                {item.variable ? 'circa ' : ''}
                <Amount cents={item.amount} />
              </span>
              <span className="flex gap-2">
                <Button
                  size="sm"
                  aria-label={`Aggiungi ${item.description}`}
                  onClick={() =>
                    void act(
                      () => api('POST', `${path}/accept`, {}),
                      'Scadenza aggiunta',
                    )
                  }
                >
                  Aggiungi
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Scarta ${item.description}`}
                  onClick={() =>
                    void act(() => api('DELETE', path), 'Proposta scartata')
                  }
                >
                  Scarta
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function RecurringRow({
  item,
  today,
  onEdit,
}: {
  item: Recurring;
  today: string;
  onEdit: () => void;
}) {
  const { accounts } = useStore();
  const late = isLate(item, today);
  const change =
    item.previousAmount !== null &&
    item.changedDate !== null &&
    item.changedDate >= shiftDays(today, -NEWS_DAYS)
      ? { from: item.previousAmount, date: item.changedDate }
      : undefined;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="min-w-32 flex-1">
        <span className="block font-medium">{item.description}</span>
        <span className="block text-xs text-muted-foreground">
          {[
            FREQUENCY_LABELS[item.frequency],
            accounts.find((entry) => entry.id === item.accountId)?.name,
            item.lastDate ? `fino al ${dateIt(item.lastDate)}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {change ? (
          <span className="block text-xs font-medium">
            {item.amount < change.from ? 'Aumentato' : 'Diminuito'} dal{' '}
            {dateIt(change.date)}: prima era{' '}
            <Amount cents={Math.abs(change.from)} />
          </span>
        ) : null}
        {item.notes ? (
          <span className="block text-xs text-muted-foreground">
            {item.notes}
          </span>
        ) : null}
      </span>
      <span className="text-right">
        <span className="block font-medium tabular-nums">
          {item.variable ? 'circa ' : ''}
          <Amount cents={item.amount} plus />
        </span>
        <span
          className={
            late
              ? 'block text-xs font-medium text-destructive'
              : 'block text-xs text-muted-foreground'
          }
        >
          {!item.active
            ? 'Sospesa'
            : late
              ? `${item.matchText ? 'In ritardo, atteso il' : 'Scaduta il'} ${dateIt(item.nextDate)}`
              : dateIt(item.nextDate)}
        </span>
      </span>
      {item.active && (late || !item.matchText) ? (
        <RecurringActions item={item} />
      ) : null}
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Modifica ${item.description}`}
        onClick={onEdit}
      >
        <Pencil aria-hidden="true" />
      </Button>
    </li>
  );
}

const yearly = (items: Recurring[]) =>
  items.reduce((sum, item) => sum + yearlyAmount(item), 0);

export function RecurringView() {
  const { categories, recurring, suggestions } = useStore();
  const [dialog, setDialog] = useState<{ item?: Recurring }>();
  const today = localDate();
  const expenses = recurring.filter((item) => item.active && item.amount < 0);
  const soon = expenses.filter((item) => item.nextDate <= shiftDays(today, 30));
  const increase = expenses.reduce(
    (sum, item) =>
      item.previousAmount !== null &&
      item.changedDate !== null &&
      item.changedDate >= shiftDays(today, -365) &&
      item.amount < item.previousAmount
        ? sum +
          yearlyAmount({
            amount: item.previousAmount - item.amount,
            frequency: item.frequency,
          })
        : sum,
    0,
  );

  const groups = new Map<string, Recurring[]>();
  for (const item of recurring) {
    const label = !item.active
      ? 'Sospese'
      : categoryLabel(categories, item.categoryId);
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  const sorted = [...groups].sort(
    ([, a], [, b]) =>
      Number(b[0]!.active) - Number(a[0]!.active) || yearly(a) - yearly(b),
  );

  return (
    <>
      <PageHeader title="Scadenze">
        <Button variant="outline" onClick={() => setDialog({})}>
          <Plus aria-hidden="true" />
          Nuova scadenza
        </Button>
      </PageHeader>
      {recurring.length ? (
        <StatGroup label="Spese fisse">
          <StatCard
            title="In media al mese"
            icon={Repeat}
            value={<Amount cents={Math.round(-yearly(expenses) / 12)} />}
          />
          <StatCard
            title="All’anno"
            icon={CalendarClock}
            value={<Amount cents={-yearly(expenses)} />}
          />
          <StatCard
            title="Prossimi 30 giorni"
            icon={CalendarDays}
            value={
              <Amount
                cents={-soon.reduce((sum, item) => sum + item.amount, 0)}
              />
            }
          />
          <StatCard
            title="Rincari"
            icon={TrendingUp}
            value={<Amount cents={increase} />}
          >
            in più all’anno
          </StatCard>
        </StatGroup>
      ) : null}
      <Suggestions items={suggestions} />
      {recurring.length ? (
        sorted.map(([label, items]) => (
          <Card key={label} className="gap-0 pb-0">
            <CardHeader className="border-b">
              <CardTitle className="min-w-0">
                <CategoryTag
                  categories={categories}
                  id={items[0]!.active ? items[0]!.categoryId : null}
                  className="max-w-full px-2.5 py-1 text-sm"
                >
                  <CategoryIcon
                    categories={categories}
                    id={items[0]!.active ? items[0]!.categoryId : null}
                    className="size-4 shrink-0"
                  />
                  <span className="truncate">{label}</span>
                </CategoryTag>
              </CardTitle>
              {items[0]!.active ? (
                <CardAction className="text-sm text-muted-foreground tabular-nums">
                  <Amount cents={Math.round(Math.abs(yearly(items)) / 12)} /> al
                  mese
                </CardAction>
              ) : null}
            </CardHeader>
            <ul className="divide-y">
              {items.map((item) => (
                <RecurringRow
                  key={item.id}
                  item={item}
                  today={today}
                  onEdit={() => setDialog({ item })}
                />
              ))}
            </ul>
          </Card>
        ))
      ) : suggestions.length ? null : (
        <EmptyState
          icon={CalendarClock}
          title="Nessuna scadenza"
          description="Aggiungi le spese fisse, come affitto, rate e abbonamenti. Cash propone da solo quelle che si ripetono nei movimenti."
        />
      )}
      {dialog ? (
        <RecurringDialog {...dialog} onClose={() => setDialog(undefined)} />
      ) : null}
    </>
  );
}
