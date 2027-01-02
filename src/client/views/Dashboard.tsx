import { useState } from 'react';
import { cn } from 'cn';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Scale,
  Upload,
  Wallet,
} from 'lucide-react';
import { localDate, shiftDays } from '@domain/dates';
import { isLate } from '@domain/recurring';
import type { Recurring, Transaction } from '@domain/model';
import { inScope } from '@domain/owners';
import {
  isWholeMonths,
  periodMonths,
  periodRange,
  previousPeriod,
} from '@domain/periods';
import {
  balances,
  budgetProgress,
  countedTransactions,
  dailyProgress,
  expensesByCategory,
  shareBase,
  inRange,
  monthlyTotals,
  totals,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { AsciiHero } from '@/components/AsciiHero';
import {
  AutomationAlert,
  TransferHintsAlert,
} from '@/components/AutomationCard';
import { BudgetMeter } from '@/components/BudgetMeter';
import { MonthlyBars, ShareBar } from '@/components/charts';
import { ChildLoanCard, ChildUseCard } from '@/components/ChildUse';
import { ExceptionalCard, UnusualCard } from '@/components/Exceptional';
import { ImportDialog } from '@/components/ImportDialog';
import { PeriodPicker } from '@/components/PeriodPicker';
import {
  ChildrenCard,
  ExchangeCard,
  PersonPicker,
} from '@/components/PersonView';
import { RecurringActions } from '@/components/RecurringActions';
import { EmptyState, PageHeader } from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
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
import { dueIt, monthIt, percent, periodIt } from '@/lib/format';
import { CategoryTile } from '@/lib/icons';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

export const FLOW_SERIES = [
  { key: 'income', label: 'Entrate', color: 'var(--income)' },
  { key: 'expense', label: 'Uscite', color: 'var(--expense)' },
];

/** Quante scadenze stanno nella panoramica; le altre sono nella sezione. */
const DUE_SHOWN = 6;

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
      {late || !item.matchText ? (
        // Sul telefono il pulsante va a capo: l'importo resta sempre intero.
        <span className="max-md:w-full max-md:pl-11">
          <RecurringActions item={item} />
        </span>
      ) : null}
    </li>
  );
}

/** Sotto il saldo, con i figli: i loro risparmi e il patrimonio con e senza. */
function WealthRows({ rows }: { rows: [label: string, cents: number][] }) {
  return (
    <a
      href="/patrimonio"
      className="mt-2 block rounded-sm border-t pt-2 outline-none active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
      onClick={(event) => {
        event.preventDefault();
        navigate('/patrimonio');
      }}
    >
      {rows.map(([label, cents]) => (
        <span
          key={label}
          className="flex justify-between gap-x-3 py-1 max-md:text-sm lg:max-2xl:flex-col"
        >
          <span>{label}</span>
          <span className="font-medium text-foreground tabular-nums">
            <Amount cents={cents} />
          </span>
        </span>
      ))}
    </a>
  );
}

export function Dashboard() {
  const {
    accounts,
    budgets,
    categories,
    loaded,
    period,
    recurring,
    scope,
    suggestions,
    unusual,
  } = useStore();
  const [editing, setEditing] = useState<Transaction>();
  const [importing, setImporting] = useState(false);

  if (!accounts.length)
    return (
      <EmptyState
        icon={Wallet}
        title="Benvenuto in Cash"
        description="Per iniziare crea il primo conto, per esempio Conto Famiglia o Contanti. Poi potrai aggiungere movimenti o importare un estratto conto."
      >
        <Button onClick={() => navigate('/conti')}>Crea un conto</Button>
      </EmptyState>
    );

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

  const { available, net } = balances(own);
  // I conti della famiglia non comprendono quelli dei figli: insieme sono tutti
  // i conti, ognuno contato una volta.
  const childAccounts = accounts.filter((item) => item.child);
  const ofChildren = !scope && childAccounts.length ? childAccounts : undefined;
  const current = totals(inPeriod, categories);
  const before = previousPeriod(period, today);
  // Senza movimenti prima, per esempio con un conto appena aggiunto, il
  // confronto direbbe solo che prima non c'erano dati.
  const earlier = inRange(counted, periodRange(before));
  const previous = earlier.length ? totals(earlier, categories) : undefined;
  const compare = (now: number, then: number | undefined) =>
    then === undefined ? null : (
      <>
        <Amount cents={now - then} plus /> su{' '}
        {isMonth
          ? monthIt(before).split(' ')[0]!.toLowerCase()
          : periodIt(before)}
      </>
    );
  const slices = expensesByCategory(inPeriod, categories);
  const progress = budgetProgress(budgets, counted, categories, period);
  // Un periodo in corso si ferma a oggi: il resto sembrerebbe una pausa.
  const progressByDay = dailyProgress(
    inPeriod,
    {
      from: range.from,
      to: today >= range.from && today < range.to ? today : range.to,
    },
    categories,
  );
  // Un solo mese si guarda dentro il suo anno.
  const year = range.to.slice(0, 4);
  const inYear = periodMonths(period).length === 1;
  const yearly = totals(inRange(counted, periodRange(year)), categories);
  const chartLabel = inYear ? year : periodIt(period);
  const chartMonths = periodMonths(inYear ? year : period);
  const movementsPath = `/movimenti?periodo=${period}${scope ? `&conto=${scope}` : ''}`;
  const due = ours(recurring).filter(
    (item) => item.active && item.nextDate <= shiftDays(today, 30),
  );
  const dueTotal = -due.reduce(
    (sum, item) => sum + Math.min(0, item.amount),
    0,
  );
  const proposals = ours(suggestions);

  return (
    <div className="dashboard-glass relative isolate flex min-w-0 flex-col gap-4 md:gap-5">
      <AsciiHero />
      <PageHeader
        title="Panoramica"
        actions={[
          {
            label: 'Importa movimenti',
            icon: Upload,
            onClick: () => setImporting(true),
          },
        ]}
      >
        <PersonPicker />
        <PeriodPicker />
      </PageHeader>
      <AutomationAlert />
      <TransferHintsAlert />
      <StatGroup label="Riepilogo">
        <StatCard
          wide
          hero
          title="Saldo di oggi"
          icon={Wallet}
          value={<Amount cents={available} living />}
        >
          {ofChildren ? (
            <WealthRows
              rows={[
                ['Risparmi dei figli', balances(ofChildren).net],
                ['Patrimonio senza figli', net],
                ['Patrimonio con i figli', balances(accounts).net],
              ]}
            />
          ) : net === available ? (
            scope ? (
              'Solo i conti scelti'
            ) : (
              'Tutti i conti'
            )
          ) : (
            <a
              href="/patrimonio"
              className="underline-offset-4 hover:underline max-md:-my-2 max-md:inline-block max-md:py-2"
              onClick={(event) => {
                event.preventDefault();
                navigate('/patrimonio');
              }}
            >
              Patrimonio: <Amount cents={net} /> ›
            </a>
          )}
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
          {compare(current.expense, previous?.expense)}
        </StatCard>
        <StatCard
          wide
          title={isMonth ? 'Risparmio del mese' : 'Risparmio'}
          icon={Scale}
          value={<Amount cents={current.net} living />}
        >
          {isMonth ? (
            <>
              {year}: <Amount cents={yearly.net} />
            </>
          ) : (
            compare(current.net, previous?.net)
          )}
        </StatCard>
      </StatGroup>
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <UnusualCard items={ours(unusual)} />
        <ChildUseCard />
        <ChildLoanCard />
        <ExceptionalCard
          transactions={latest}
          path={`${movementsPath}&tipo=eccezionali`}
        />
        <ChildrenCard />
        <ExchangeCard transactions={scope ? latest : inRange(loaded, range)} />
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Prossime scadenze</CardTitle>
            {due.length ? (
              <CardDescription>
                <Amount cents={dueTotal} /> entro 30 giorni
              </CardDescription>
            ) : null}
            <CardAction>
              <Button
                variant="ghost"
                size="sm"
                className="max-md:-mt-2 max-md:-mr-3 max-md:text-muted-foreground"
                onClick={() => navigate('/scadenze')}
              >
                {due.length > DUE_SHOWN ? `Tutte (${due.length})` : 'Gestisci'}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {due.length ? (
              <ul className="grid grid-cols-1 gap-3 max-md:gap-4">
                {due.slice(0, DUE_SHOWN).map((item) => (
                  <DueRow key={item.id} item={item} today={today} />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                Nessuna scadenza nei prossimi 30 giorni.
              </p>
            )}
            {proposals.length ? (
              <Button
                variant="secondary"
                className="mt-4 w-full"
                onClick={() => navigate('/scadenze')}
              >
                {proposals.length === 1
                  ? '1 nuova proposta da confermare'
                  : `${proposals.length} nuove proposte da confermare`}
              </Button>
            ) : null}
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Dove vanno i soldi</CardTitle>
          </CardHeader>
          <CardContent>
            {slices.length ? (
              <ul className="grid grid-cols-1 gap-3 max-md:gap-1">
                {slices.slice(0, 7).map((slice) => (
                  <li key={slice.id}>
                    <button
                      type="button"
                      className="grid w-full gap-1.5 rounded-sm text-left outline-none active:opacity-70 max-md:py-1.5 focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() =>
                        navigate(`${movementsPath}&categoria=${slice.id}`)
                      }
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
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Andamento {chartLabel}</CardTitle>
          </CardHeader>
          <CardContent>
            <MonthlyBars
              label={`Entrate e uscite per mese, ${chartLabel}`}
              data={monthlyTotals(
                inYear ? counted : inPeriod,
                chartMonths,
                categories,
              ).map(({ month: key, income, expense }) => ({
                month: key,
                income,
                expense,
              }))}
              series={FLOW_SERIES}
            />
          </CardContent>
        </Card>
        {/* I budget sono della famiglia, non di una persona. */}
        {scope ? null : (
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Budget</CardTitle>
              {progress.length && !isWholeMonths(range) ? (
                <CardDescription>
                  In proporzione ai giorni scelti
                </CardDescription>
              ) : null}
              <CardAction>
                <Button
                  variant="ghost"
                  size="sm"
                  className="max-md:-mt-2 max-md:-mr-3 max-md:text-muted-foreground"
                  onClick={() => navigate('/budget')}
                >
                  {progress.length ? 'Gestisci' : 'Imposta'}
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4">
              {progress.length ? (
                progress
                  .slice(0, 5)
                  .map((item) => (
                    <BudgetMeter key={item.categoryId} item={item} />
                  ))
              ) : (
                <p className="text-muted-foreground">
                  Nessun budget nel periodo scelto.
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
      <Card className="gap-2 pb-2">
        <CardHeader>
          <CardTitle>Ultimi movimenti</CardTitle>
          <CardAction>
            <Button
              variant="ghost"
              size="sm"
              className="max-md:-mt-2 max-md:-mr-3 max-md:text-muted-foreground"
              onClick={() => navigate(movementsPath)}
            >
              Vedi tutti
            </Button>
          </CardAction>
        </CardHeader>
        {latest.length ? (
          <ul className="divide-y">
            {latest.slice(0, 8).map((item) => (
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
      {editing ? (
        <TransactionDialog
          transaction={editing}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
    </div>
  );
}
