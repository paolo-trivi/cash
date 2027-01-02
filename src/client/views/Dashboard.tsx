import { useState, type ReactNode } from 'react';
import { cn } from 'cn';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Gauge,
  Scale,
  Upload,
  Wallet,
} from 'lucide-react';
import { localDate, shiftDays } from '@domain/dates';
import { isLate } from '@domain/recurring';
import type { Recurring, Transaction } from '@domain/model';
import { exchanges, inScope, scopes, SHARED } from '@domain/owners';
import { isWholeMonths, periodRange, previousPeriod } from '@domain/periods';
import { registerNow } from '@domain/schedule';
import {
  balances,
  budgetProgress,
  countedTransactions,
  dailyProgress,
  exceptionalTransactions,
  expensesByCategory,
  shareBase,
  inRange,
  totals,
  type BudgetProgress,
  type Slice,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { AsciiHero } from '@/components/AsciiHero';
import { moment, useConnectionName } from '@/components/AutomationCard';
import { BudgetMeter } from '@/components/BudgetMeter';
import { ShareBar } from '@/components/charts';
import { ChildLoanCard } from '@/components/ChildUse';
import { ImportDialog } from '@/components/ImportDialog';
import { LinkRow } from '@/components/LinkRow';
import { PeriodPicker } from '@/components/PeriodPicker';
import {
  ChildrenRow,
  ExchangeCard,
  PersonPicker,
} from '@/components/PersonView';
import { RecurringActions } from '@/components/RecurringActions';
import { PageHeader } from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import { SpendingChanges } from '@/components/SpendingChanges';
import { ToDoRow } from '@/components/ToDo';
import { TransactionDialog } from '@/components/TransactionDialog';
import { TransactionRow } from '@/components/TransactionRow';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Welcome } from '@/components/Welcome';
import { bankAlerts } from '@/lib/bank-alerts';
import { dueIt, percent } from '@/lib/format';
import { CategoryTile } from '@/lib/icons';
import {
  budgetsToWatch,
  comparedTo,
  DUE_SHOWN,
  LATEST_SHOWN,
  monthLeft,
  netLabel,
  topCategories,
  yearLabel,
} from '@/lib/overview';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

function DueRow({ item, today }: { item: Recurring; today: string }) {
  const { categories } = useStore();
  const late = isLate(item, today);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <CategoryTile
        categories={categories}
        id={item.categoryId}
        className="size-8"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{item.description}</span>
        <span
          className={cn(
            'block text-xs text-muted-foreground',
            late && 'font-medium text-destructive',
          )}
        >
          {late ? (item.matchText ? 'In ritardo, atteso ' : 'Scaduta ') : ''}
          {dueIt(item.nextDate, today)}
        </span>
      </span>
      <span className="shrink-0 font-medium tabular-nums">
        <Amount cents={item.amount} plus />
      </span>
      {registerNow(item, today) ? (
        // Sul telefono il pulsante va a capo: l'importo resta sempre intero.
        <span className="max-md:w-full max-md:pl-11">
          <RecurringActions item={item} />
        </span>
      ) : null}
    </li>
  );
}

/** Il pulsante in alto a destra di un riquadro: porta all'elenco intero. */
function SeeAll({ label = 'Vedi tutti', to }: { label?: string; to: string }) {
  return (
    <CardAction>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground -mr-2 max-md:-my-2.5 max-md:-mr-3"
        onClick={() => navigate(to)}
      >
        {label}
      </Button>
    </CardAction>
  );
}

/** Dal saldo a ciò che si può ancora spendere, come in un conto a mente. */
function LeftRow({ toPay, left }: { toPay: number; left: number }) {
  return (
    <a
      href="/scadenze"
      className="flex min-h-[2.75rem] items-center gap-2 border-t py-2 pr-3.5 pl-4 tabular-nums outline-none hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-primary/10"
      onClick={(event) => {
        event.preventDefault();
        navigate('/scadenze');
      }}
    >
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
          {toPay ? (
            <>
              <span>Da pagare entro fine mese</span>
              <span className="ml-auto">
                <Amount cents={toPay} />
              </span>
            </>
          ) : (
            'Niente da pagare entro fine mese'
          )}
        </span>
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-medium">
          {left < 0 ? 'Ti mancano' : 'Ti restano'}
          <span className="ml-auto text-base font-semibold tracking-tight">
            <Amount cents={Math.abs(left)} />
          </span>
        </span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
    </a>
  );
}

/** Le scadenze più vicine; quelle in ritardo vengono prima da sole. */
function DueBlock({ due, today }: { due: Recurring[]; today: string }) {
  if (!due.length)
    return (
      <LinkRow
        icon={CalendarClock}
        title="Nessuna scadenza in arrivo"
        onClick={() => navigate('/scadenze')}
      >
        Nei prossimi 30 giorni
      </LinkRow>
    );
  const total = -due.reduce((sum, item) => sum + Math.min(0, item.amount), 0);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Prossime scadenze</CardTitle>
        {/* Con solo entrate in arrivo non c'è nulla da pagare. */}
        {total > 0 ? (
          <CardDescription>
            <Amount cents={total} /> entro 30 giorni
          </CardDescription>
        ) : null}
        <SeeAll label="Vedi tutte" to="/scadenze" />
      </CardHeader>
      <CardContent>
        <ul className="grid grid-cols-1 gap-3 max-md:gap-4">
          {due.slice(0, DUE_SHOWN).map((item) => (
            <DueRow key={item.id} item={item} today={today} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Solo i budget che chiedono attenzione: se vanno bene, basta dirlo. */
function BudgetBlock({
  progress,
  closed,
  whole,
}: {
  progress: BudgetProgress[];
  /** Il periodo è finito: un budget quasi esaurito non è più un rischio. */
  closed: boolean;
  /** Mesi interi; altrimenti contano in proporzione ai giorni. */
  whole: boolean;
}) {
  const watch = budgetsToWatch(progress, closed);
  if (!watch.length)
    return (
      <LinkRow
        icon={progress.length ? CircleCheck : Gauge}
        title={progress.length ? 'Budget in regola' : 'Imposta un budget'}
        onClick={() => navigate('/budget')}
      >
        {progress.length
          ? progress.length === 1
            ? `${progress[0]!.name}: entro il limite`
            : `Tutte e ${progress.length} le categorie sono entro il limite`
          : 'Scegli quanto spendere al mese in una categoria'}
      </LinkRow>
    );
  const fine = progress.length - watch.length;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Budget da tenere d’occhio</CardTitle>
        {whole ? null : (
          <CardDescription>In proporzione ai giorni scelti</CardDescription>
        )}
        <SeeAll to="/budget" />
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-4">
        {watch.map((item) => (
          <BudgetMeter key={item.categoryId} item={item} />
        ))}
        {fine ? (
          <p className="text-xs text-muted-foreground">
            {fine === 1
              ? 'L’altro è in regola.'
              : `Gli altri ${fine} sono in regola.`}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Le categorie più grandi; le altre si aprono qui, senza cambiare periodo. */
function CategoriesBlock({
  slices,
  exceptional,
  path,
}: {
  slices: Slice[];
  /** Ciò che i totali del periodo non contano, con il suo segno. */
  exceptional: number | undefined;
  /** I movimenti del periodo, da restringere a una categoria. */
  path: string;
}) {
  const { categories } = useStore();
  const [all, setAll] = useState(false);
  const { top, rest } = topCategories(slices, all ? slices.length : undefined);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Dove vanno i soldi</CardTitle>
      </CardHeader>
      <CardContent>
        {slices.length ? (
          <ul className="grid grid-cols-1 gap-3 max-md:gap-1">
            {top.map((slice) => (
              <li key={slice.id}>
                <button
                  type="button"
                  className="grid w-full gap-1.5 rounded-sm text-left outline-none active:opacity-70 max-md:py-1.5 focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => navigate(`${path}&categoria=${slice.id}`)}
                >
                  <span className="flex items-center gap-2">
                    <CategoryTile categories={categories} id={slice.id} />
                    <span className="min-w-0 flex-1 truncate">
                      {slice.name}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {percent(slice.amount, shareBase(slices))}
                    </span>
                    <span className="font-medium tabular-nums">
                      <Amount cents={slice.amount} />
                    </span>
                  </span>
                  <ShareBar value={slice.amount} max={slices[0]!.amount} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            Nessuna uscita nel periodo scelto.
          </p>
        )}
        {rest.count ? (
          <FootLink expands onClick={() => setAll(true)} amount={rest.amount}>
            {rest.count === 1
              ? 'Un’altra categoria'
              : `Altre ${rest.count} categorie`}
          </FootLink>
        ) : null}
        {exceptional === undefined ? null : (
          <FootLink
            onClick={() => navigate(`${path}&tipo=eccezionali`)}
            amount={exceptional}
          >
            Eccezionali, a parte
          </FootLink>
        )}
      </CardContent>
    </Card>
  );
}

/** Una riga discreta in fondo a un riquadro. */
function FootLink({
  amount,
  expands,
  onClick,
  children,
}: {
  amount: number;
  /** Apre il resto qui sotto invece di un'altra sezione. */
  expands?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const Chevron = expands ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      className="mt-2 -mb-2 flex min-h-[2.75rem] w-full items-center gap-2 border-t text-left text-muted-foreground outline-none active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring md:mt-3"
      onClick={onClick}
    >
      <span className="min-w-0 flex-1">{children}</span>
      <span className="tabular-nums">
        <Amount cents={amount} />
      </span>
      <Chevron aria-hidden="true" className="size-4" />
    </button>
  );
}

/** Sotto il saldo: di chi è, o a quando risale se arriva dalle banche. */
function BalanceNote() {
  const { accounts, automation, members, scope } = useStore();
  const nameOf = useConnectionName();
  if (scope) {
    const name = scopes(accounts, members).find(
      (item) => item.value === scope,
    )?.label;
    return scope === SHARED
      ? 'Solo i conti in comune'
      : `Solo i conti di ${name}`;
  }
  const [oldest] = automation.connections
    .flatMap((item) => item.lastSyncAt ?? [])
    .toSorted();
  // Con un avviso aperto la data farebbe credere che sia tutto a posto.
  return oldest && !bankAlerts(accounts, automation, nameOf).length
    ? `Banche lette ${moment(oldest)}`
    : null;
}

export function Dashboard() {
  const { accounts, budgets, categories, loaded, period, recurring, scope } =
    useStore();
  const [editing, setEditing] = useState<Transaction>();
  const [importing, setImporting] = useState(false);
  const [explaining, setExplaining] = useState(false);

  if (!accounts.length) return <Welcome />;

  const own = inScope(accounts, scope);
  const ids = new Set(own.map((item) => item.id));
  const ours = <T extends { accountId: string }>(items: T[]) =>
    items.filter((item) => ids.has(item.accountId));

  const today = localDate();
  const range = periodRange(period);
  const isMonth = period.length === 7;
  const all = ours(loaded);
  const counted = countedTransactions(all, categories);
  const latest = inRange(all, range);
  const inPeriod = inRange(counted, range);

  const current = totals(inPeriod, categories);
  const before = previousPeriod(period, today);
  // Senza movimenti prima, per esempio con un conto appena aggiunto, il
  // confronto direbbe solo che prima non c'erano dati.
  const beforeRange = periodRange(before);
  const earlier = inRange(counted, beforeRange);
  // I primi giorni di un mese possono essere vuoti anche se i dati ci sono.
  const known =
    earlier.length > 0 ||
    (isMonth &&
      before.length !== 7 &&
      counted.some((item) => item.date < beforeRange.from));
  const previous = known ? totals(earlier, categories) : undefined;
  /** `opens`: il segno che toccando si legge il perché. */
  const compare = (now: number, then: number | undefined, opens = false) =>
    then === undefined || (!now && !then) ? null : (
      <span className="block min-w-0">
        <span className="flex items-center justify-between gap-1 font-medium tabular-nums">
          <Amount cents={now - then} plus />
          {opens ? (
            <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
          ) : null}
        </span>
        rispetto{' '}
        <span className="inline-block">{comparedTo(before, period)}</span>
      </span>
    );
  const exceptional = exceptionalTransactions(latest, categories);
  // Un periodo in corso si ferma a oggi: il resto sembrerebbe una pausa.
  const progressByDay = dailyProgress(
    inPeriod,
    {
      from: range.from,
      to: today >= range.from && today < range.to ? today : range.to,
    },
    categories,
  );
  const year = range.to.slice(0, 4);
  const yearly = totals(inRange(counted, periodRange(year)), categories);
  const movementsPath = `/movimenti?periodo=${period}${scope ? `&conto=${scope}` : ''}`;
  const { available } = balances(own);
  const left = monthLeft(available, ours(recurring), period, today);
  const slices = expensesByCategory(inPeriod, categories);
  const due = ours(recurring).filter(
    (item) => item.active && item.nextDate <= shiftDays(today, 30),
  );

  return (
    <div className="relative isolate flex min-w-0 flex-col gap-4 md:gap-5">
      <AsciiHero />
      <PageHeader
        title="Panoramica"
        actions={[
          {
            label: 'Importa un estratto conto',
            icon: Upload,
            onClick: () => setImporting(true),
          },
        ]}
      >
        {/* Sul telefono di chi e quando stanno su una riga sola. */}
        <div className="flex items-center gap-2 max-md:w-full max-md:flex-wrap">
          <div className="max-md:min-w-0 max-md:shrink-0 max-md:grow max-md:basis-[7.25rem] empty:hidden">
            <PersonPicker compact />
          </div>
          {/* Con il testo molto grande il mese va a capo, intero. */}
          <div className="min-w-0 flex-1 max-md:grow-[999] max-md:basis-40">
            <PeriodPicker />
          </div>
        </div>
      </PageHeader>
      <StatGroup label="Riepilogo">
        <StatCard
          wide
          hero
          title="Saldo di oggi"
          icon={Wallet}
          value={<Amount cents={available} living />}
          foot={left ? <LeftRow {...left} /> : null}
          action={
            <a
              href="/patrimonio"
              className="-my-3 -mr-2 inline-flex items-center gap-0.5 rounded-sm px-2 py-3 outline-none hover:text-foreground active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
              onClick={(event) => {
                event.preventDefault();
                navigate('/patrimonio');
              }}
            >
              Patrimonio
              <ChevronRight aria-hidden="true" className="size-4" />
            </a>
          }
        >
          <BalanceNote />
        </StatCard>
        <StatCard
          title="Entrate"
          icon={ArrowDownLeft}
          value={<Amount cents={current.income} living />}
          trend={progressByDay.income}
        >
          {compare(current.income, previous?.income)}
        </StatCard>
        <StatCard
          title="Uscite"
          icon={ArrowUpRight}
          value={<Amount cents={current.expense} living />}
          trend={progressByDay.expense}
        >
          {previous && (current.expense || previous.expense) ? (
            <button
              type="button"
              aria-haspopup="dialog"
              className="-mx-2 -my-1.5 min-h-[2.75rem] w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring active:bg-muted"
              onClick={() => setExplaining(true)}
            >
              {compare(current.expense, previous.expense, true)}
              <span className="sr-only">: cosa è cambiato</span>
            </button>
          ) : null}
        </StatCard>
        <StatCard
          row
          title={netLabel(current.net, isMonth)}
          icon={Scale}
          value={<Amount cents={current.net} living />}
        >
          {isMonth ? (
            <>
              {yearLabel(year, today)}: <Amount cents={yearly.net} />
            </>
          ) : (
            compare(current.net, previous?.net)
          )}
        </StatCard>
      </StatGroup>
      <ToDoRow />
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <div className="grid min-w-0 grid-cols-1 gap-4 md:gap-5">
          <ChildLoanCard />
          <DueBlock due={due} today={today} />
          {/* I budget sono della famiglia, non di una persona. */}
          {scope ? null : (
            <BudgetBlock
              progress={budgetProgress(budgets, counted, categories, period)}
              closed={today > range.to}
              whole={isWholeMonths(range)}
            />
          )}
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-4 md:gap-5">
          <CategoriesBlock
            key={`${period} ${scope}`}
            slices={slices}
            exceptional={
              exceptional.length
                ? exceptional.reduce((sum, item) => sum + item.amount, 0)
                : undefined
            }
            path={movementsPath}
          />
          {/* Spiega perché il saldo di una persona cambia senza entrate. */}
          {scope && exchanges(latest, accounts, scope).length ? (
            <ExchangeCard transactions={latest} />
          ) : null}
        </div>
      </div>
      <Card className="gap-2 pb-2">
        <CardHeader>
          <CardTitle>Ultimi movimenti</CardTitle>
          <SeeAll to={movementsPath} />
        </CardHeader>
        {latest.length ? (
          <ul className="divide-y">
            {latest.slice(0, LATEST_SHOWN).map((item) => (
              <TransactionRow
                key={item.id}
                transaction={item}
                showDate
                onOpen={() => setEditing(item)}
              />
            ))}
          </ul>
        ) : (
          <p className="px-4 pb-2 text-muted-foreground">
            Nessun movimento nel periodo scelto.
          </p>
        )}
      </Card>
      <ChildrenRow />
      {editing ? (
        <TransactionDialog
          transaction={editing}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {explaining ? (
        <SpendingChanges
          than={comparedTo(before, period, true)}
          now={slices}
          before={expensesByCategory(earlier, categories)}
          exceptional={
            exceptional.length > 0 ||
            exceptionalTransactions(inRange(all, beforeRange), categories)
              .length > 0
          }
          onClose={() => setExplaining(false)}
        />
      ) : null}
      {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
    </div>
  );
}
