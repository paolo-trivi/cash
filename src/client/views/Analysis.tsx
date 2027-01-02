import { useEffect, useMemo, useState } from 'react';
import { cn } from 'cn';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChartColumn,
  ChevronDown,
  Scale,
} from 'lucide-react';
import { localDate } from '@domain/dates';
import type { Transaction } from '@domain/model';
import { inScope } from '@domain/owners';
import {
  lastMonths,
  type Period,
  periodMonths,
  periodRange,
} from '@domain/periods';
import {
  categoryLabel,
  countedTransactions,
  exceptionalTransactions,
  expenseFlow,
  expensesByCategory,
  inRange,
  shareBase,
  monthlyTotals,
  totals,
  UNCATEGORIZED,
  type Slice,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { CheckField } from '@/components/TransactionDialog';
import { FLOW_SERIES, MonthlyBars, ShareBar } from '@/components/charts';
import { ExceptionalCard } from '@/components/Exceptional';
import { MoneyFlowChart } from '@/components/MoneyFlowChart';
import { PeriodPicker } from '@/components/PeriodPicker';
import { ExchangeCard, PersonPicker } from '@/components/PersonView';
import { EmptyState, PageHeader, RoomyStats } from '@/components/shared';
import { SideScroll } from '@/components/SideScroll';
import { StatCard, StatGroup } from '@/components/StatCard';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SelectField } from '@/components/ui/selection-field';
import { Spinner } from '@/components/ui/spinner';
import {
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { CategoryTile } from '@/lib/icons';
import { api } from '@/lib/api';
import { newestFirst } from '@/lib/charts';
import { monthShort, percent, periodIt } from '@/lib/format';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

/**
 * Ferma mentre i mesi scorrono, così si sa sempre di quale riga si parla. Il
 * bordo compare quando sotto passa qualcosa.
 */
const FIRST_COLUMN =
  'sticky left-0 z-[1] h-auto min-w-28 max-w-28 bg-card py-2 pr-2 pl-0 whitespace-normal wrap-anywhere md:min-w-40 md:max-w-40 after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:hidden after:w-3 after:border-l after:border-border after:bg-linear-to-r after:from-card after:to-transparent group-data-scrolled/scroll:after:block';
/** I mesi si fermano accanto alla prima colonna: un importo a metà inganna. */
const MONTHS_STOP = 'snap-x snap-mandatory scroll-pl-28 md:scroll-pl-40';

/** Un importo della tabella; dove non c'è nulla, sempre la stessa lineetta. */
function Cell({ cents, strong }: { cents: number; strong?: boolean }) {
  return (
    <TableCell
      className={cn(
        'px-1.5 text-right tabular-nums md:px-2',
        strong && 'font-medium',
      )}
    >
      {cents ? (
        <Amount cents={cents} />
      ) : (
        <span className="text-muted-foreground">–</span>
      )}
    </TableCell>
  );
}

/**
 * I movimenti del periodo. Di solito lo store li ha già; un periodo più lontano
 * si legge qui, senza spostare quello della Panoramica. `undefined` finché non
 * arrivano: mai «0 €» provvisori.
 */
function usePeriodTransactions(period: Period) {
  const { loaded, loadedRange } = useStore();
  const { from, to } = periodRange(period);
  const ready = loadedRange.from <= from && loadedRange.to >= to;
  const [read, setRead] = useState<{
    period: Period;
    transactions?: Transaction[];
    error?: string;
  }>();
  // Dopo ogni modifica lo store si rilegge: si rilegge anche questo periodo.
  useEffect(() => {
    if (ready) return;
    let current = true;
    api<Transaction[]>('GET', `/transactions?from=${from}&to=${to}`).then(
      (transactions) => current && setRead({ period, transactions }),
      (cause: Error) => current && setRead({ period, error: cause.message }),
    );
    return () => {
      current = false;
    };
  }, [ready, period, from, to, loaded]);
  return useMemo((): { transactions?: Transaction[]; error?: string } => {
    if (ready) return { transactions: inRange(loaded, { from, to }) };
    return read?.period === period ? read : {};
  }, [ready, loaded, from, to, read, period]);
}

/** Il flusso delle uscite in verticale: un tocco apre le sottocategorie. */
function SliceList({ slices, total }: { slices: Slice[]; total: number }) {
  const { categories } = useStore();
  return (
    <ul className="@container grid grid-cols-1 gap-1">
      {slices.map((slice) => {
        const row = (
          <span className="grid min-h-11 grid-cols-1 gap-1.5 py-1.5">
            <span className="flex items-center gap-2 @max-[14rem]:flex-wrap">
              <CategoryTile categories={categories} id={slice.id} />
              <span className="min-w-0 flex-1 truncate @max-[14rem]:basis-24">
                {slice.name}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {percent(slice.amount, total)}
              </span>
              <span className="font-medium tabular-nums">
                <Amount cents={slice.amount} />
              </span>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'size-4 text-muted-foreground transition-transform group-open:rotate-180',
                  !slice.children.length && 'invisible',
                )}
              />
            </span>
            <ShareBar value={slice.amount} max={slices[0]!.amount} />
          </span>
        );
        return (
          <li key={slice.id}>
            {slice.children.length ? (
              <details className="group">
                <summary className="cursor-pointer list-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  {row}
                </summary>
                <ul className="grid grid-cols-1 gap-2 py-2 pr-6 pl-9 text-muted-foreground">
                  {slice.children.map((child) => (
                    <li key={child.id} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate">{child.name}</span>
                      <span className="tabular-nums">
                        <Amount cents={child.amount} />
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Analysis() {
  const isMobile = useIsMobile();
  const store = useStore();
  const { accounts, categories, members, scope } = store;
  // Finché non si sceglie, gli ultimi dodici mesi: l'anno in corso a gennaio
  // sarebbe quasi vuoto.
  const start = lastMonths(localDate(), 12);
  const [picked, setPicked] = useState<Period>();
  const period = picked ?? start;
  const { transactions, error } = usePeriodTransactions(period);
  const [chosen, setChosen] = useState('');
  const [everything, setEverything] = useState(false);
  const { own, counted } = useMemo(() => {
    const chosen = new Set(inScope(accounts, scope).map((item) => item.id));
    const own = (transactions ?? []).filter((item) =>
      chosen.has(item.accountId),
    );
    return {
      own,
      counted: countedTransactions(own, categories, everything),
    };
  }, [accounts, categories, everything, scope, transactions]);
  const exceptional = exceptionalTransactions(own, categories).length > 0;
  const data = useMemo(() => {
    const months = monthlyTotals(counted, periodMonths(period), categories);
    const slices = expensesByCategory(counted, categories);
    const rows = months.map((item) => ({
      ...item,
      amounts: new Map(
        expensesByCategory(
          counted.filter(({ date }) => date.startsWith(item.month)),
          categories,
        ).map((slice) => [slice.id, slice.amount]),
      ),
    }));
    return { months: rows, slices };
  }, [counted, categories, period]);
  const { months, slices } = data;
  // Nella tabella si parte da ciò che è appena successo; i grafici vanno avanti
  // nel tempo come sempre.
  const recent = newestFirst(months);
  const sum = totals(counted, categories);
  // Senza nastri da disegnare (solo rimborsi) resta l'elenco.
  const flow = expenseFlow(slices);
  // Un mese con una spesa e il suo rimborso è attivo, anche se fa zero.
  const activeMonths = months.filter(({ month }) =>
    counted.some((item) => item.date.startsWith(month)),
  ).length;

  const dates = periodIt(period);
  const header = (
    <PageHeader title="Analisi">
      <PersonPicker />
      <PeriodPicker
        choice={{ period, setPeriod: setPicked }}
        name={(value) => (value === start ? 'Ultimi 12 mesi' : periodIt(value))}
      />
    </PageHeader>
  );

  if (!transactions)
    return (
      <>
        {header}
        {error ? (
          <div role="alert" className="grid justify-items-start gap-3">
            <p className="text-destructive">{error}</p>
            <Button variant="outline" onClick={() => void store.reload()}>
              Riprova
            </Button>
          </div>
        ) : (
          <Spinner />
        )}
      </>
    );

  if (!counted.length && !exceptional)
    return (
      <>
        {header}
        {!accounts.length ? (
          <EmptyState
            icon={ChartColumn}
            title="Ancora niente da analizzare"
            description="Crea il primo conto e aggiungi i movimenti: qui vedrai dove vanno i soldi, mese per mese."
          >
            <Button onClick={() => navigate('/conti')}>Crea un conto</Button>
          </EmptyState>
        ) : period === start ? (
          <EmptyState
            icon={ChartColumn}
            title="Nessun movimento negli ultimi 12 mesi"
            description="Aggiungi i movimenti, o importali dalla banca: qui vedrai dove vanno i soldi, mese per mese."
          >
            <Button onClick={() => navigate('/movimenti')}>
              Vai ai movimenti
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={ChartColumn}
            title="Nessun movimento in questo periodo"
            description={`${dates}: qui non c’è nulla da mostrare. Scegli altre date, o torna agli ultimi 12 mesi.`}
          >
            <Button onClick={() => setPicked(undefined)}>Ultimi 12 mesi</Button>
          </EmptyState>
        )}
      </>
    );

  const category = slices.find((item) => item.id === chosen) ?? slices[0];
  const people = [
    ...members.map((item) => ({
      id: item.id as string | null,
      name: item.name,
    })),
    { id: null, name: 'Non indicato' },
  ]
    .map((person) => ({
      ...person,
      amount: totals(
        counted.filter((item) => item.paidBy === person.id),
        categories,
      ).expense,
    }))
    .filter((person) => person.amount)
    .sort((a, b) => b.amount - a.amount);

  return (
    <>
      {header}
      <RoomyStats>
        <StatGroup label={`Riepilogo ${dates}`}>
          <StatCard
            title="Entrate"
            icon={ArrowDownLeft}
            value={<Amount cents={sum.income} />}
          />
          <StatCard
            title="Uscite"
            icon={ArrowUpRight}
            value={<Amount cents={sum.expense} />}
          />
          <StatCard
            title="Risparmio"
            icon={Scale}
            value={<Amount cents={sum.net} />}
          />
          <StatCard
            title="Media al mese"
            icon={CalendarDays}
            value={
              <Amount
                cents={Math.round(sum.expense / Math.max(1, activeMonths))}
              />
            }
          >
            Uscite, su {activeMonths === 1 ? '1 mese' : `${activeMonths} mesi`}{' '}
            con movimenti
          </StatCard>
        </StatGroup>
      </RoomyStats>
      {exceptional ? (
        <>
          {/* Sul telefono la scritta, che si tocca come la casella, è alta 44 px. */}
          <div className="max-md:[&_label]:min-h-11">
            <CheckField
              label="Conta anche le spese e le entrate eccezionali"
              checked={everything}
              onChange={setEverything}
            />
          </div>
          {everything ? null : (
            <ExceptionalCard
              transactions={own}
              path={`/movimenti?periodo=${period}&tipo=eccezionali${scope ? `&conto=${scope}` : ''}`}
            />
          )}
        </>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Entrate e uscite</CardTitle>
            <CardDescription>{dates}</CardDescription>
          </CardHeader>
          <CardContent>
            <MonthlyBars
              label={`Entrate e uscite per mese, ${dates}`}
              data={months.map(({ month, income, expense }) => ({
                month,
                income,
                expense,
              }))}
              series={FLOW_SERIES}
            />
          </CardContent>
        </Card>
        {category ? (
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="max-md:col-span-2">
                Andamento per categoria
              </CardTitle>
              <CardDescription className="max-md:col-span-2">
                {dates}
              </CardDescription>
              {/* Sul telefono sotto il titolo, largo quanto il riquadro. */}
              <CardAction className="max-md:col-span-2 max-md:col-start-1 max-md:row-start-3 max-md:mt-1 max-md:w-full">
                <SelectField
                  aria-label="Categoria"
                  className="max-md:w-full"
                  options={slices.map((item) => ({
                    value: item.id,
                    label: item.name,
                  }))}
                  value={category.id}
                  onValueChange={setChosen}
                />
              </CardAction>
            </CardHeader>
            <CardContent>
              <MonthlyBars
                label={`Uscite per ${category.name} per mese, ${dates}`}
                data={months.map(({ month, amounts }) => ({
                  month,
                  amount: amounts.get(category.id) ?? 0,
                }))}
                series={[
                  {
                    key: 'amount',
                    label: category.name,
                    color: 'var(--expense)',
                  },
                ]}
              />
            </CardContent>
          </Card>
        ) : null}
      </div>
      {slices.length ? (
        <>
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Dove vanno i soldi</CardTitle>
              <CardDescription>
                {dates}
                {isMobile && slices.some((slice) => slice.children.length)
                  ? ', tocca una voce per i dettagli'
                  : ''}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {isMobile || !flow.links.length ? (
                <SliceList slices={slices} total={shareBase(slices)} />
              ) : (
                <MoneyFlowChart
                  flow={flow}
                  label={`Uscite divise per categoria e sottocategoria, ${dates}`}
                />
              )}
            </CardContent>
          </Card>
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Uscite per categoria e mese</CardTitle>
              <CardDescription>
                {dates}
                {recent.length > 1 ? ', dal mese più recente' : ''}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SideScroll
                key={period}
                className={MONTHS_STOP}
                label="Uscite per categoria e mese, scorre di lato"
              >
                <table className="w-full text-sm">
                  <TableHeader>
                    <TableRow>
                      <TableHead
                        scope="col"
                        className={cn(FIRST_COLUMN, 'align-bottom')}
                      >
                        Categoria
                      </TableHead>
                      {recent.map(({ month }) => (
                        <TableHead
                          key={month}
                          scope="col"
                          className="h-auto snap-start px-1.5 py-2 text-right align-bottom leading-tight md:px-2"
                        >
                          {monthShort(month)}{' '}
                          <span className="block text-xs font-normal text-muted-foreground">
                            {month.slice(0, 4)}
                          </span>
                        </TableHead>
                      ))}
                      <TableHead
                        scope="col"
                        className="h-auto px-1.5 py-2 text-right align-bottom md:px-2"
                      >
                        Totale
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {slices.map((slice) => (
                      <TableRow key={slice.id}>
                        <TableHead scope="row" className={FIRST_COLUMN}>
                          <span className="line-clamp-3">
                            {slice.id === UNCATEGORIZED
                              ? slice.name
                              : categoryLabel(categories, slice.id)}
                          </span>
                        </TableHead>
                        {recent.map(({ month, amounts }) => (
                          <Cell
                            key={month}
                            cents={amounts.get(slice.id) ?? 0}
                          />
                        ))}
                        <Cell cents={slice.amount} strong />
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    {(
                      [
                        ['Uscite', 'expense'],
                        ['Entrate', 'income'],
                        ['Differenza', 'net'],
                      ] as const
                    ).map(([label, key]) => (
                      <TableRow key={key}>
                        <TableHead
                          scope="row"
                          className={cn(
                            FIRST_COLUMN,
                            'bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))]',
                          )}
                        >
                          {label}
                        </TableHead>
                        {recent.map((item) => (
                          <Cell key={item.month} cents={item[key]} />
                        ))}
                        <Cell cents={sum[key]} />
                      </TableRow>
                    ))}
                  </TableFooter>
                </table>
              </SideScroll>
            </CardContent>
          </Card>
        </>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        {scope || !people.length ? null : (
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Chi ha pagato</CardTitle>
              <CardDescription>{dates}</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="grid grid-cols-1 gap-3">
                {people.map((person) => (
                  <li key={person.id} className="grid gap-1.5">
                    <span className="flex justify-between gap-3">
                      {person.name}
                      <span className="font-medium tabular-nums">
                        <Amount cents={person.amount} />
                      </span>
                    </span>
                    <ShareBar value={person.amount} max={people[0]!.amount} />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
        <ExchangeCard dates={dates} transactions={scope ? own : transactions} />
      </div>
    </>
  );
}
