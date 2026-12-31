import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChartColumn,
  Scale,
} from 'lucide-react';
import {
  categoryLabel,
  expenseFlow,
  expensesByCategory,
  monthlyTotals,
  totals,
  UNCATEGORIZED,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { MonthlyBars, ShareBar } from '@/components/charts';
import { MoneyFlowChart } from '@/components/MoneyFlowChart';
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
import { monthShort } from '@/lib/format';
import { useStore } from '@/lib/store';
import { FLOW_SERIES } from './Dashboard';

export function Analysis() {
  const { categories, counted, members, year } = useStore();
  const [chosen, setChosen] = useState('');
  const data = useMemo(() => {
    const months = monthlyTotals(counted, year);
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
  const sum = totals(counted);
  const activeMonths = months.filter(
    (item) => item.income || item.expense,
  ).length;

  if (!counted.length)
    return (
      <>
        <PageHeader title="Analisi">
          <YearPicker />
        </PageHeader>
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
      amount: totals(counted.filter((item) => item.paidBy === person.id))
        .expense,
    }))
    .filter((person) => person.amount)
    .sort((a, b) => b.amount - a.amount);

  return (
    <>
      <PageHeader title="Analisi">
        <YearPicker />
      </PageHeader>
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
          title="Uscite medie al mese"
          icon={CalendarDays}
          value={<Amount cents={Math.round(sum.expense / activeMonths)} />}
        >
          Su {activeMonths === 1 ? '1 mese' : `${activeMonths} mesi`} con
          movimenti
        </StatCard>
      </StatGroup>
      <div className="grid items-start gap-5 lg:grid-cols-2">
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
              <CardTitle>Flusso delle uscite</CardTitle>
            </CardHeader>
            <CardContent>
              <MoneyFlowChart
                flow={expenseFlow(slices)}
                label={`Uscite del ${year} divise per categoria e sottocategoria; i valori per categoria sono nella tabella che segue`}
              />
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
                    <TableHead>Categoria</TableHead>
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
                      <TableCell className="font-medium">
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
                      <TableCell>{label}</TableCell>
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
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Chi ha pagato</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-3">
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
        </>
      ) : null}
    </>
  );
}
