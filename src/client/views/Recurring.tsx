import { useState } from 'react';
import { cn } from 'cn';
import {
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Repeat,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { localDate, shiftDays, type Frequency } from '@domain/dates';
import type { Recurring, RecurringInput, Suggestion } from '@domain/model';
import { plainEuro } from '@domain/money';
import { NEVER } from '@domain/reminders';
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
  Segmented,
  TextField,
  useAccountOptions,
  useMemberOptions,
} from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import {
  BIG_AMOUNT,
  CheckField,
  DirectionField,
  requireCents,
} from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { api } from '@/lib/api';
import {
  dateIt,
  dueIt,
  FREQUENCY_LABELS,
  leadIt,
  monthIt,
  reminderOptions,
  reminderValue,
  remindDaysOf,
} from '@/lib/format';
import { useIsMobile } from '@/hooks/use-mobile';
import { CategoryIcon, CategoryTag, CategoryTile } from '@/lib/icons';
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
  const [direction, setDirection] = useState<'income' | 'expense'>(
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
  const [reminder, setReminder] = useState(
    item?.remindDays == null ? '' : String(item.remindDays),
  );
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
          remindDays: remindDaysOf(reminder),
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
      <TextField
        label="Descrizione"
        value={description}
        onChange={setDescription}
        maxLength={500}
        placeholder="Affitto, assicurazione, palestra…"
        required
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <DirectionField value={direction} onChange={setDirection} />
        <TextField
          label="Importo (€)"
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          placeholder="0,00"
          required
          className={BIG_AMOUNT}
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
              <span className="flex gap-2 max-md:w-full max-md:*:flex-1">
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
  showCategory,
  onEdit,
}: {
  item: Recurring;
  today: string;
  showCategory?: boolean;
  onEdit: () => void;
}) {
  const { accounts, categories } = useStore();
  const late = isLate(item, today);
  const change =
    item.previousAmount !== null &&
    item.changedDate !== null &&
    item.changedDate >= shiftDays(today, -NEWS_DAYS)
      ? { from: item.previousAmount, date: item.changedDate }
      : undefined;
  const details = [
    FREQUENCY_LABELS[item.frequency],
    accounts.find((entry) => entry.id === item.accountId)?.name,
    item.lastDate ? `fino al ${dateIt(item.lastDate)}` : '',
    item.remindDays !== null && item.remindDays !== NEVER
      ? `promemoria ${leadIt(item.remindDays).toLowerCase()}`
      : '',
  ];
  return (
    <li className="flex flex-wrap items-center gap-x-3 px-4 hover:bg-muted/40 active:bg-muted/60">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-sm py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onEdit}
      >
        {showCategory ? (
          <CategoryTile
            categories={categories}
            id={item.categoryId}
            className="size-9"
          />
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="sr-only">Modifica </span>
          <span className="block font-medium max-md:text-[0.9375rem]">
            {item.description}
          </span>
          <span className="block text-xs text-muted-foreground">
            {details.filter(Boolean).join(' · ')}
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
        <span className="shrink-0 text-right">
          <span className="block font-medium whitespace-nowrap tabular-nums">
            {item.variable ? 'circa ' : ''}
            <Amount cents={item.amount} plus />
          </span>
          <span
            className={cn(
              'block text-xs text-muted-foreground',
              late && 'font-medium text-destructive',
            )}
          >
            {!item.active
              ? 'Sospesa'
              : late
                ? `${item.matchText ? 'Attesa' : 'Scaduta'} ${dueIt(item.nextDate, today)}`
                : dueIt(item.nextDate, today)}
          </span>
        </span>
      </button>
      {item.active && (late || !item.matchText) ? (
        <span
          className={cn(
            'max-md:w-full max-md:pb-3',
            showCategory && 'max-md:pl-12',
          )}
        >
          <RecurringActions item={item} />
        </span>
      ) : null}
    </li>
  );
}

type Order = 'date' | 'category';

/** Per data: prima quelle in ritardo, poi mese per mese, in fondo le sospese. */
function byDate(items: Recurring[], today: string): [string, Recurring[]][] {
  const groups = new Map<string, Recurring[]>();
  const sorted = [...items].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      a.nextDate.localeCompare(b.nextDate),
  );
  for (const item of sorted) {
    const label = !item.active
      ? 'Sospese'
      : isLate(item, today)
        ? 'In ritardo'
        : monthIt(item.nextDate.slice(0, 7));
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return [...groups];
}

const yearly = (items: Recurring[]) =>
  items.reduce((sum, item) => sum + yearlyAmount(item), 0);

export function RecurringView() {
  const isMobile = useIsMobile();
  const { accounts, categories, recurring, suggestions } = useStore();
  const [dialog, setDialog] = useState<{ item?: Recurring }>();
  const [order, setOrder] = useState<Order>(() =>
    isMobile ? 'date' : 'category',
  );
  const today = localDate();
  const children = new Set(
    accounts.filter((item) => item.child).map((item) => item.id),
  );
  const expenses = recurring.filter(
    (item) => item.active && item.amount < 0 && !children.has(item.accountId),
  );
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
      : children.has(item.accountId)
        ? 'Dei figli'
        : categoryLabel(categories, item.categoryId);
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  const sorted = [...groups].sort(
    ([, a], [, b]) =>
      Number(b[0]!.active) - Number(a[0]!.active) || yearly(a) - yearly(b),
  );

  return (
    <>
      <PageHeader
        title="Scadenze"
        actions={[
          {
            label: 'Nuova scadenza',
            icon: CalendarPlus,
            onClick: () => setDialog({}),
          },
        ]}
      />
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
            title="Entro 30 giorni"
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
        <>
          <div className="md:w-80">
            <Segmented
              label="Ordine delle scadenze"
              hideLabel
              options={[
                { value: 'date', label: 'Per data' },
                { value: 'category', label: 'Per categoria' },
              ]}
              value={order}
              onChange={setOrder}
            />
          </div>
          {order === 'date'
            ? byDate(recurring, today).map(([label, items]) => (
                <Card key={label} className="gap-0 py-0">
                  <h2 className="flex items-baseline justify-between gap-3 border-b px-4 py-3">
                    <span
                      className={cn(
                        'text-base font-semibold',
                        label === 'In ritardo' && 'text-destructive',
                      )}
                    >
                      {label}
                    </span>
                    {items[0]!.active ? (
                      <span className="text-sm text-muted-foreground tabular-nums">
                        <Amount
                          cents={items.reduce(
                            (sum, item) => sum + item.amount,
                            0,
                          )}
                        />
                      </span>
                    ) : null}
                  </h2>
                  <ul className="divide-y">
                    {items.map((item) => (
                      <RecurringRow
                        key={item.id}
                        item={item}
                        today={today}
                        showCategory
                        onEdit={() => setDialog({ item })}
                      />
                    ))}
                  </ul>
                </Card>
              ))
            : sorted.map(([label, items]) => {
                const id = items[0]!.active ? items[0]!.categoryId : null;
                return (
                  <Card key={label} className="gap-0 py-0">
                    <h2 className="flex items-center justify-between gap-3 border-b px-4 py-3">
                      <CategoryTag
                        categories={categories}
                        id={id}
                        className="px-2.5 py-1 text-sm"
                      >
                        <CategoryIcon
                          categories={categories}
                          id={id}
                          className="size-4 shrink-0"
                        />
                        <span className="truncate">{label}</span>
                      </CategoryTag>
                      {items[0]!.active ? (
                        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                          <Amount
                            cents={Math.round(Math.abs(yearly(items)) / 12)}
                          />{' '}
                          al mese
                        </span>
                      ) : null}
                    </h2>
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
                );
              })}
        </>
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
