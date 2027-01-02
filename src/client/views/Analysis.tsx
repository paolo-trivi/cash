import { useMemo, useState } from 'react';
import { cn } from 'cn';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChartColumn,
  ChevronDown,
  Scale,
} from 'lucide-react';
import { inScope } from '@domain/owners';
import { periodMonths } from '@domain/periods';
import {
  categoryLabel,
  countedTransactions,
  exceptionalTransactions,
  expenseFlow,
  expensesByCategory,
  shareBase,
  monthlyTotals,
  totals,
  UNCATEGORIZED,
  type Slice,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { CheckField } from '@/components/TransactionDialog';
import { MonthlyBars, ShareBar } from '@/components/charts';
import { ExceptionalCard } from '@/components/Exceptional';
import { MoneyFlowChart } from '@/components/MoneyFlowChart';
import { ExchangeCard, PersonPicker } from '@/components/PersonView';
import { EmptyState, PageHeader, YearPicker } from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SelectField } from '@/components/ui/selection-field';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { CategoryTile } from '@/lib/icons';
import { monthShort, percent } from '@/lib/format';
import { useStore } from '@/lib/store';
import { FLOW_SERIES } from './Dashboard';

/** Ferma mentre i mesi scorrono, così si sa sempre di quale riga si parla. */
const FIRST_COLUMN =
  'max-md:sticky max-md:left-0 max-md:z-[1] max-md:max-w-32 max-md:truncate max-md:bg-card max-md:pl-0';

/** Il flusso delle uscite in verticale: un tocco apre le sottocategorie. */
function SliceList({ slices, total }: { slices: Slice[]; total: number }) {
  const { categories } = useStore();
  return (
    <ul className="grid grid-cols-1 gap-1">
      {slices.map((slice) => {
        const row = (
          <span className="grid gap-1.5 py-1.5">
            <span className="flex items-center gap-2">
              <CategoryTile categories={categories} id={slice.id} />
              <span className="min-w-0 flex-1 truncate">{slice.name}</span>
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
  const { accounts, categories, members, scope, year } = store;
  const [chosen, setChosen] = useState('');
  const [everything, setEverything] = useState(false);
  const { own, counted } = useMemo(() => {
    const chosen = new Set(inScope(accounts, scope).map((item) => item.id));
    const own = store.transactions.filter((item) => chosen.has(item.accountId));
    return {
      own,
      counted: countedTransactions(own, categories, everything),
    };
  }, [accounts, categories, everything, scope, store.transactions]);
  const exceptional = exceptionalTransactions(own, categories).length > 0;
  const data = useMemo(() => {
    const months = monthlyTotals(
      counted,
      periodMonths(String(year)),
      categories,
    );
    const slices = expensesByCategory(counted, categories);
    const byMonth = months.map(
      ({ month }) =>
        new Map(
          expensesByCategory(
            counted.filter((item) => item.date.startsWith(month)),
            categories,
          ).map((slice) => [slice.id, slice.amount]),
        ),
    );
    return { months, slices, byMonth };
  }, [counted, categories, year]);
  const { months, slices, byMonth } = data;
  const sum = totals(counted, categories);
  // Senza nastri da disegnare (solo rimborsi) resta l'elenco.
  const flow = expenseFlow(slices);
  // Un mese con una spesa e il suo rimborso è attivo, anche se fa zero.
  const activeMonths = months.filter(({ month }) =>
    counted.some((item) => item.date.startsWith(month)),
  ).length;

  const header = (
    <PageHeader title="Analisi">
      <PersonPicker />
      <YearPicker />
    </PageHeader>
  );

  if (!counted.length && !exceptional)
    return (
      <>
        {header}
        <EmptyState
          icon={ChartColumn}
          title={`Nessun dato per il ${year}`}
          description="Aggiungi o importa dei movimenti per vedere l’andamento dell’anno."
        />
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
      <StatGroup label={`Riepilogo ${year}`}>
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
      {exceptional ? (
        <>
          <CheckField
            label="Conta anche le spese e le entrate eccezionali"
            checked={everything}
            onChange={setEverything}
          />
          {everything ? null : (
            <ExceptionalCard
              transactions={own}
              path={`/movimenti?periodo=${year}&tipo=eccezionali${scope ? `&conto=${scope}` : ''}`}
            />
          )}
        </>
      ) : null}
      <ExchangeCard transactions={scope ? own : store.transactions} />
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Entrate e uscite</CardTitle>
          </CardHeader>
          <CardContent>
            <MonthlyBars
              label={`Entrate e uscite per mese nel ${year}`}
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
              <CardTitle>Andamento per categoria</CardTitle>
              <CardAction>
                <SelectField
                  aria-label="Categoria"
                  size="sm"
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
                label={`Uscite per ${category.name} per mese nel ${year}`}
                data={months.map(({ month }, index) => ({
                  month,
                  amount: byMonth[index]!.get(category.id) ?? 0,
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
              <CardTitle>
                {isMobile ? 'Dove vanno i soldi' : 'Flusso delle uscite'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isMobile || !flow.links.length ? (
                <SliceList slices={slices} total={shareBase(slices)} />
              ) : (
                <MoneyFlowChart
                  flow={flow}
                  label={`Uscite del ${year} divise per categoria e sottocategoria; i valori per categoria sono nella tabella che segue`}
                />
              )}
            </CardContent>
          </Card>
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Uscite per categoria e mese</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className={FIRST_COLUMN}>Categoria</TableHead>
                    {months.map(({ month }) => (
                      <TableHead key={month} className="text-right">
                        {monthShort(month)}
                      </TableHead>
                    ))}
                    <TableHead className="text-right">Totale</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {slices.map((slice) => (
                    <TableRow key={slice.id}>
                      <TableCell className={cn(FIRST_COLUMN, 'font-medium')}>
                        {slice.id === UNCATEGORIZED
                          ? slice.name
                          : categoryLabel(categories, slice.id)}
                      </TableCell>
                      {byMonth.map((amounts, index) => (
                        <TableCell
                          key={index}
                          className="text-right tabular-nums"
                        >
                          {amounts.has(slice.id) ? (
                            <Amount cents={amounts.get(slice.id)!} />
                          ) : (
                            '–'
                          )}
                        </TableCell>
                      ))}
                      <TableCell className="text-right font-medium tabular-nums">
                        <Amount cents={slice.amount} />
                      </TableCell>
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
                      <TableCell className={FIRST_COLUMN}>{label}</TableCell>
                      {months.map((item) => (
                        <TableCell
                          key={item.month}
                          className="text-right tabular-nums"
                        >
                          <Amount cents={item[key]} />
                        </TableCell>
                      ))}
                      <TableCell className="text-right tabular-nums">
                        <Amount cents={sum[key]} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableFooter>
              </Table>
            </CardContent>
          </Card>
          {scope ? null : (
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>Chi ha pagato</CardTitle>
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
        </>
      ) : null}
    </>
  );
}
