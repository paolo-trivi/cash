import { useId, useState } from 'react';
import { cn } from 'cn';
import {
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  ChevronRight,
  Plus,
  Repeat,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { localDate, shiftDays } from '@domain/dates';
import type { Recurring, Suggestion } from '@domain/model';
import { FAMILY, isChildScope, onAccountsOf } from '@domain/owners';
import { NEVER } from '@domain/reminders';
import { isLate, yearlyAmount } from '@domain/recurring';
import { dueGroups, dueTotals, endLabel, registerNow } from '@domain/schedule';
import { categoryLabel } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { LinkRow } from '@/components/LinkRow';
import { RecurringDialog } from '@/components/RecurringDialog';
import { RecurringActions } from '@/components/RecurringActions';
import { EmptyState, PageHeader, Segmented } from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { api } from '@/lib/api';
import { dateIt, dueIt, FREQUENCY_LABELS, leadIt, monthIt } from '@/lib/format';
import { useIsMobile } from '@/hooks/use-mobile';
import { CategoryIcon, CategoryTag, CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

/** Un aumento resta segnalato per tre mesi. */
const NEWS_DAYS = 90;

/** «circa» in piccolo: i numeri restano allineati fra una riga e l'altra. */
function DueAmount({
  item,
  plus,
}: {
  item: Pick<Recurring, 'amount' | 'variable'>;
  plus?: boolean;
}) {
  return (
    <span className="block font-medium whitespace-nowrap tabular-nums">
      {item.variable ? (
        <span className="text-xs font-normal text-muted-foreground">
          circa{' '}
        </span>
      ) : null}
      <Amount cents={item.amount} plus={plus} />
    </span>
  );
}

/** Le proposte di Cash: una riga sola, che si apre quando serve. */
function Suggestions({
  items,
  open,
  onToggle,
}: {
  items: Suggestion[];
  open: boolean;
  onToggle: () => void;
}) {
  const { act, categories } = useStore();
  const id = useId();
  if (!items.length) return null;
  return (
    <Card className="gap-0 py-0">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          className="flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left font-medium outline-none hover:bg-muted/40 focus-visible:bg-muted active:bg-muted/60"
          onClick={onToggle}
        >
          <Repeat
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="min-w-0 flex-1">
            {items.length === 1
              ? 'Trovato 1 pagamento che si ripete'
              : `Trovati ${items.length} pagamenti che si ripetono`}
          </span>
          <ChevronRight
            aria-hidden="true"
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
        </button>
      </h2>
      <div id={id} hidden={!open} className="border-t">
        <p className="px-4 pt-3 pb-1 text-muted-foreground">
          Cash li ha visti nei movimenti. Aggiungi quelli da seguire; se ne
          scarti uno, non lo ripropone.
        </p>
        <ul className="divide-y">
          {items.map((item) => {
            const path = `/suggestions/${encodeURIComponent(item.merchant)}`;
            return (
              <li
                key={item.merchant}
                className="flex flex-wrap items-center gap-3 px-4 py-3"
              >
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className="block font-medium">{item.description}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[
                      FREQUENCY_LABELS[item.frequency],
                      `${item.payments} pagamenti`,
                      categoryLabel(categories, item.categoryId),
                    ].join(' · ')}
                  </span>
                </span>
                <DueAmount item={item} />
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
      </div>
    </Card>
  );
}

interface Stat {
  title: string;
  icon: LucideIcon;
  cents: number;
  note?: string;
  /** Sul telefono titolo e nota stanno in una riga. */
  short?: string;
}
/** Sul telefono i numeri stanno stretti: la pagina serve a vedere cosa scade. */
function Stats({ items }: { items: Stat[] }) {
  const isMobile = useIsMobile();
  if (!isMobile)
    return (
      <StatGroup label="Spese fisse">
        {items.map(({ title, icon, cents, note }) => (
          <StatCard
            key={title}
            title={title}
            icon={icon}
            value={<Amount cents={cents} />}
          >
            {note}
          </StatCard>
        ))}
      </StatGroup>
    );
  return (
    <Card role="group" aria-label="Spese fisse" className="gap-0 py-0">
      <dl className="grid grid-cols-2">
        {items.map(({ title, short = title, cents }) => (
          // L'ombra disegna le linee, come nei riquadri grandi.
          <div
            key={title}
            className="min-w-0 px-4 py-1.5 shadow-[-1px_-1px_0_var(--border)]"
          >
            <dt className="text-xs text-muted-foreground">{short}</dt>
            <dd className="text-base leading-snug font-semibold tracking-tight wrap-anywhere tabular-nums">
              <Amount cents={cents} />
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** «Da pagare 74,00 €», «In arrivo 2.350,00 €»: solo la parte che c'è. */
function DueTotals({ items }: { items: Recurring[] }) {
  const { toPay, toReceive } = dueTotals(items);
  const part = (label: string, cents: number) =>
    cents ? (
      <span className="whitespace-nowrap">
        {label}{' '}
        <span className="font-medium text-foreground tabular-nums">
          <Amount cents={cents} />
        </span>
      </span>
    ) : null;
  return (
    <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
      {part('Da pagare', toPay)}
      {part('In arrivo', toReceive)}
    </p>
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
  const now = registerNow(item, today);
  const change =
    item.previousAmount !== null &&
    item.changedDate !== null &&
    item.changedDate >= shiftDays(today, -NEWS_DAYS)
      ? { from: item.previousAmount, date: item.changedDate }
      : undefined;
  const details = [
    FREQUENCY_LABELS[item.frequency],
    accounts.find((entry) => entry.id === item.accountId)?.name,
    item.lastDate
      ? `${endLabel({ ...item, lastDate: item.lastDate })} ${dateIt(item.lastDate)}`
      : '',
    item.remindDays !== null && item.remindDays !== NEVER
      ? `promemoria ${leadIt(item.remindDays).toLowerCase()}`
      : '',
  ];
  return (
    <li className="relative flex flex-wrap items-center gap-x-3 px-4 hover:bg-muted/40 active:bg-muted/60">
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
        <span className="min-w-0 flex-1 wrap-anywhere">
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
        {/* Sul telefono «Registra» sta qui sotto, a portata di pollice. */}
        <span
          className={cn(
            'shrink-0 text-right',
            now && 'max-md:min-h-22 max-md:min-w-26',
          )}
        >
          <DueAmount item={item} plus />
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
      {item.active && (now || !item.matchText) ? (
        <span
          className={cn(
            now
              ? 'max-md:absolute max-md:right-4 max-md:bottom-3'
              : 'max-md:-mt-2 max-md:w-full max-md:pb-1',
            !now && showCategory && 'max-md:pl-12',
          )}
        >
          <RecurringActions item={item} early={!now} />
        </span>
      ) : null}
    </li>
  );
}

type Order = 'date' | 'category';

const yearly = (items: Recurring[]) =>
  items.reduce((sum, item) => sum + yearlyAmount(item), 0);

export function RecurringView() {
  const isMobile = useIsMobile();
  const store = useStore();
  const { accounts, categories, scope, setScope } = store;
  // Come in Panoramica: conta di chi è il conto, non chi paga.
  const ours = onAccountsOf(store.recurring, accounts, scope);
  const suggestions = onAccountsOf(store.suggestions, accounts, scope);
  const [dialog, setDialog] = useState<{ item?: Recurring }>();
  const [order, setOrder] = useState<Order>(() =>
    isMobile ? 'date' : 'category',
  );
  // Senza scadenze le proposte sono la cosa da fare: si vedono già aperte.
  const [showProposals, setShowProposals] = useState(!store.recurring.length);
  const today = localDate();
  const children = new Set(
    accounts.filter((item) => item.child).map((item) => item.id),
  );
  // Chi guarda i soldi di un figlio vede le sue spese; la famiglia no.
  const ofChild = isChildScope(accounts, scope);
  const expenses = ours.filter(
    (item) =>
      item.active &&
      item.amount < 0 &&
      (ofChild || !children.has(item.accountId)),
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
  for (const item of ours) {
    const label = !item.active
      ? 'Sospese'
      : !ofChild && children.has(item.accountId)
        ? 'Dei figli'
        : categoryLabel(categories, item.categoryId);
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  const sorted = [...groups].sort(
    ([, a], [, b]) =>
      Number(b[0]!.active) - Number(a[0]!.active) || yearly(a) - yearly(b),
  );

  // Per data vengono dopo ciò che scade adesso: prima del primo mese futuro.
  const dated = dueGroups(ours, today);
  const future = dated.findIndex(
    ({ key }) => key !== 'late' && key > today.slice(0, 7),
  );
  // Un avviso può riguardare un conto fuori dalla vista: qui si sa che c'è.
  const elsewhere = store.recurring.filter(
    (item) => item.active && !ours.includes(item),
  );
  const lateElsewhere = elsewhere.filter((item) => isLate(item, today)).length;
  const proposals = (
    <Suggestions
      key="proposals"
      items={suggestions}
      open={showProposals}
      onToggle={() => setShowProposals(!showProposals)}
    />
  );

  return (
    <>
      <PageHeader
        title="Scadenze"
        actions={[
          {
            label: 'Nuova scadenza',
            icon: Plus,
            onClick: () => setDialog({}),
          },
        ]}
      />
      {/* Con le sole entrate sarebbero quattro zeri. */}
      {expenses.length ? (
        <Stats
          items={[
            {
              title: 'In media al mese',
              icon: Repeat,
              cents: Math.round(-yearly(expenses) / 12),
            },
            {
              title: 'All’anno',
              icon: CalendarClock,
              cents: -yearly(expenses),
            },
            {
              title: 'Entro 30 giorni',
              icon: CalendarDays,
              cents: -soon.reduce((sum, item) => sum + item.amount, 0),
            },
            {
              title: 'Rincari',
              icon: TrendingUp,
              cents: increase,
              note: 'in più all’anno',
              short: 'Rincari all’anno',
            },
          ]}
        />
      ) : null}
      {ours.length && elsewhere.length ? (
        <LinkRow
          icon={Users}
          title={
            elsewhere.length === 1
              ? '1 altra scadenza in famiglia'
              : `Altre ${elsewhere.length} scadenze in famiglia`
          }
          onClick={() => setScope(FAMILY)}
        >
          {lateElsewhere
            ? `${lateElsewhere} in ritardo, su altri conti`
            : 'Su altri conti'}
        </LinkRow>
      ) : null}
      {order === 'category' || !ours.length ? proposals : null}
      {ours.length ? (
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
            ? dated
                .map(({ key, items }) => (
                  <Card key={key} className="gap-0 py-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b px-4 py-3 max-md:py-2.5">
                      <h2
                        className={cn(
                          'text-base font-semibold',
                          key === 'late' && 'text-destructive',
                        )}
                      >
                        {key === 'late'
                          ? 'In ritardo'
                          : key === 'paused'
                            ? 'Sospese'
                            : monthIt(key)}
                      </h2>
                      {key === 'paused' ? null : <DueTotals items={items} />}
                    </div>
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
                .toSpliced(future < 0 ? dated.length : future, 0, proposals)
            : sorted.map(([label, items]) => {
                const id = items[0]!.active ? items[0]!.categoryId : null;
                return (
                  <Card key={label} className="gap-0 py-0">
                    <h2 className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-3">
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
      ) : suggestions.length ? null : elsewhere.length ? (
        <EmptyState
          icon={CalendarClock}
          title="Nessuna scadenza su questi conti"
          description={
            lateElsewhere
              ? `In famiglia ${lateElsewhere === 1 ? 'ce n’è 1' : `ce ne sono ${lateElsewhere}`} in ritardo, su altri conti.`
              : 'Quelle della famiglia sono su altri conti.'
          }
        >
          <Button onClick={() => setScope(FAMILY)}>
            Vedi tutte le scadenze
          </Button>
          <Button variant="outline" onClick={() => setDialog({})}>
            <CalendarPlus aria-hidden="true" />
            Aggiungi una scadenza
          </Button>
        </EmptyState>
      ) : (
        <EmptyState
          icon={CalendarClock}
          title="Nessuna scadenza"
          description="Aggiungi le spese fisse, come affitto, rate e abbonamenti. Cash propone da solo quelle che si ripetono nei movimenti."
        >
          <Button onClick={() => setDialog({})}>
            <CalendarPlus aria-hidden="true" />
            Aggiungi una scadenza
          </Button>
        </EmptyState>
      )}
      {dialog ? (
        <RecurringDialog {...dialog} onClose={() => setDialog(undefined)} />
      ) : null}
    </>
  );
}
