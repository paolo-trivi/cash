import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Scale,
  Upload,
  Wallet,
} from 'lucide-react';
import { localDate, shiftDays, shiftMonth } from '@domain/dates';
import { isLate } from '@domain/recurring';
import type { Transaction } from '@domain/model';
import {
  balances,
  budgetProgress,
  expensesByCategory,
  monthlyTotals,
  totals,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { AutomationAlert } from '@/components/AutomationCard';
import { BudgetMeter } from '@/components/BudgetMeter';
import { MonthlyBars, ShareBar } from '@/components/charts';
import { ImportDialog } from '@/components/ImportDialog';
import { RecurringActions } from '@/components/RecurringActions';
import { EmptyState, MonthPicker, PageHeader } from '@/components/shared';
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
import { dateIt, monthIt } from '@/lib/format';
import { CategoryTile } from '@/lib/icons';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

export const FLOW_SERIES = [
  { key: 'income', label: 'Entrate', color: 'var(--income)' },
  { key: 'expense', label: 'Uscite', color: 'var(--expense)' },
];

export function Dashboard() {
  const {
    accounts,
    budgets,
    categories,
    counted,
    month,
    recurring,
    suggestions,
    transactions,
    year,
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

  const inMonth = (value: string) =>
    counted.filter((item) => item.date.startsWith(value));
  const { available, net } = balances(accounts);
  const current = totals(inMonth(month));
  const yearly = totals(counted);
  const previousMonth = shiftMonth(month, -1);
  // Il mese prima di gennaio sta in un anno non caricato.
  const previous =
    previousMonth.slice(0, 4) === String(year)
      ? totals(inMonth(previousMonth))
      : undefined;
  const compare = (now: number, before: number | undefined) =>
    before === undefined ? null : (
      <>
        <Amount cents={now - before} plus /> rispetto a{' '}
        {monthIt(previousMonth).split(' ')[0]!.toLowerCase()}
      </>
    );
  const slices = expensesByCategory(inMonth(month), categories);
  const progress = budgetProgress(budgets, counted, categories, month);
  const today = localDate();
  const due = recurring.filter(
    (item) => item.active && item.nextDate <= shiftDays(today, 30),
  );
  const latest = transactions.filter((item) => item.date.startsWith(month));

  return (
    <>
      <PageHeader title="Panoramica">
        <MonthPicker />
        <Button variant="outline" onClick={() => setImporting(true)}>
          <Upload aria-hidden="true" />
          Importa
        </Button>
      </PageHeader>
      <AutomationAlert />
      <StatGroup label="Riepilogo">
        <StatCard
          title="Saldo di oggi"
          icon={Wallet}
          value={<Amount cents={available} />}
        >
          {net === available ? (
            'Tutti i conti'
          ) : (
            <>
              Patrimonio: <Amount cents={net} />
            </>
          )}
        </StatCard>
        <StatCard
          title="Entrate del mese"
          icon={ArrowDownLeft}
          value={<Amount cents={current.income} />}
        >
          {compare(current.income, previous?.income)}
        </StatCard>
        <StatCard
          title="Uscite del mese"
          icon={ArrowUpRight}
          value={<Amount cents={current.expense} />}
        >
          {compare(current.expense, previous?.expense)}
        </StatCard>
        <StatCard
          title="Risparmio del mese"
          icon={Scale}
          value={<Amount cents={current.net} />}
        >
          {year}: <Amount cents={yearly.net} />
        </StatCard>
      </StatGroup>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Dove vanno i soldi</CardTitle>
          </CardHeader>
          <CardContent>
            {slices.length ? (
              <ul className="grid gap-3">
                {slices.slice(0, 7).map((slice) => (
                  <li key={slice.id}>
                    <button
                      type="button"
                      className="grid w-full gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() =>
                        navigate(
                          `/movimenti?categoria=${slice.id}&mese=${month}`,
                        )
                      }
                    >
                      <span className="flex items-center gap-2">
                        <CategoryTile categories={categories} id={slice.id} />
                        <span className="min-w-0 flex-1 truncate">
                          {slice.name}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {Math.round((slice.amount / current.expense) * 100)}%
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
                Nessuna uscita in {monthIt(month).toLowerCase()}.
              </p>
            )}
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Andamento {year}</CardTitle>
          </CardHeader>
          <CardContent>
            <MonthlyBars
              label={`Entrate e uscite per mese nel ${year}`}
              data={monthlyTotals(counted, year).map(
                ({ month: key, income, expense }) => ({
                  month: key,
                  income,
                  expense,
                }),
              )}
              series={FLOW_SERIES}
            />
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Budget</CardTitle>
            <CardAction>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate('/budget')}
              >
                Gestisci
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-4">
            {progress.length ? (
              progress
                .slice(0, 5)
                .map((item) => (
                  <BudgetMeter key={item.categoryId} item={item} />
                ))
            ) : (
              <p className="text-muted-foreground">
                Nessun budget per questo mese.
              </p>
            )}
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Prossime scadenze</CardTitle>
            {suggestions.length ? (
              <CardDescription>
                {suggestions.length === 1
                  ? '1 nuova proposta da confermare'
                  : `${suggestions.length} nuove proposte da confermare`}
              </CardDescription>
            ) : null}
            <CardAction>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate('/scadenze')}
              >
                Gestisci
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {due.length ? (
              <ul className="grid gap-3">
                {due.map((item) => (
                  <li key={item.id} className="flex items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {item.description}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {isLate(item, today)
                          ? item.matchText
                            ? 'In ritardo, atteso il '
                            : 'Scaduta il '
                          : ''}
                        {dateIt(item.nextDate)}
                      </span>
                    </span>
                    <span className="tabular-nums">
                      <Amount cents={item.amount} plus />
                    </span>
                    {isLate(item, today) || !item.matchText ? (
                      <RecurringActions item={item} />
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                Nessuna scadenza nei prossimi 30 giorni.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
      <Card className="gap-2 pb-2">
        <CardHeader>
          <CardTitle>Ultimi movimenti</CardTitle>
          <CardAction>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate(`/movimenti?mese=${month}`)}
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
            Nessun movimento in {monthIt(month).toLowerCase()}.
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
    </>
  );
}
