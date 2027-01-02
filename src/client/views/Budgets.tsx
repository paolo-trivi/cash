import { useState } from 'react';
import { Gauge, Plus, Users } from 'lucide-react';
import { localDate } from '@domain/dates';
import type { BudgetInput } from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import { budgetProgress } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { BudgetBar, BudgetMeter } from '@/components/BudgetMeter';
import {
  CategoryField,
  EmptyState,
  FormDialog,
  MonthPicker,
  PageHeader,
  TextField,
} from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api';
import { monthIt } from '@/lib/format';
import { monthPoint } from '@/lib/month-point';
import { useStore } from '@/lib/store';

function BudgetDialog({
  current,
  onClose,
}: {
  current?: { categoryId: string; budget: number };
  onClose: () => void;
}) {
  const { month, reload } = useStore();
  const [categoryId, setCategoryId] = useState(current?.categoryId ?? '');
  const [amount, setAmount] = useState(
    current ? plainEuro(current.budget) : '',
  );
  return (
    <FormDialog
      title={current ? 'Modifica budget' : 'Nuovo budget'}
      description={`Vale da ${monthIt(month).toLowerCase()} in poi. I mesi precedenti non cambiano. Scrivi 0 per toglierlo.`}
      disabled={!categoryId}
      onSubmit={async () => {
        const cents = parseEuro(amount);
        if (cents === undefined || cents < 0)
          throw new Error('Scrivi un importo, per esempio 300.');
        await api('PUT', '/budgets', {
          categoryId,
          month,
          amount: cents,
        } satisfies BudgetInput);
        await reload();
      }}
      onClose={onClose}
    >
      {current ? null : (
        <CategoryField
          value={categoryId}
          onChange={setCategoryId}
          none="Scegli la categoria…"
        />
      )}
      <TextField
        label="Budget mensile (€)"
        value={amount}
        onChange={setAmount}
        inputMode="decimal"
        placeholder="0,00"
        required
      />
    </FormDialog>
  );
}

export function Budgets() {
  const { budgets, categories, counted, month, scope } = useStore();
  const [dialog, setDialog] = useState<{
    current?: { categoryId: string; budget: number };
  }>();
  const progress = budgetProgress(budgets, counted, categories, month);
  // Il budget di una sottocategoria sta già dentro quello della principale.
  const budgeted = new Set(progress.map((item) => item.categoryId));
  const top = progress.filter((item) => {
    const parent = categories.find(
      (entry) => entry.id === item.categoryId,
    )?.parentId;
    return !parent || !budgeted.has(parent);
  });
  const point = monthPoint(month, localDate());
  const total = (key: 'budget' | 'spent') =>
    top.reduce((sum, item) => sum + item[key], 0);
  return (
    <>
      <PageHeader
        title="Budget"
        actions={[
          { label: 'Nuovo budget', icon: Plus, onClick: () => setDialog({}) },
        ]}
      >
        <MonthPicker />
      </PageHeader>
      {scope ? (
        // Nelle altre sezioni si vedono i conti scelti, qui no: va detto.
        <p className="-my-1 flex items-center gap-2 text-sm text-muted-foreground">
          <Users aria-hidden="true" className="size-4 shrink-0" />
          Budget di tutta la famiglia
        </p>
      ) : null}
      {progress.length ? (
        <Card className="gap-0 pb-1">
          <CardContent className="grid gap-2 border-b pb-4">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-muted-foreground">Spesi in tutto</span>
              <span className="tabular-nums">
                <span className="text-xl font-semibold tracking-tight">
                  <Amount cents={total('spent')} />
                </span>{' '}
                <span className="text-muted-foreground">
                  di <Amount cents={total('budget')} />
                </span>
              </span>
            </p>
            <BudgetBar
              spent={total('spent')}
              budget={total('budget')}
              today={point?.percent}
            />
            {point ? (
              <p className="flex items-center gap-2 pt-1 text-sm text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="h-3.5 w-0.5 shrink-0 rounded-full bg-muted-foreground"
                />
                Oggi è il giorno {point.day} di {point.days}
              </p>
            ) : null}
          </CardContent>
          <ul className="divide-y">
            {progress.map((item) => (
              <li key={item.categoryId}>
                <button
                  type="button"
                  className="block w-full px-4 py-3 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted/60 active:bg-muted/60"
                  onClick={() => setDialog({ current: item })}
                >
                  <span className="sr-only">Modifica il budget: </span>
                  <BudgetMeter item={item} today={point?.percent} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <EmptyState
          icon={Gauge}
          title="Nessun budget"
          description="Scegli una categoria, per esempio la spesa, e quanto vuoi spendere al mese: qui vedi quanto ti resta. Il limite di una categoria vale anche per le sue sottocategorie."
        >
          <Button onClick={() => setDialog({})}>
            <Plus aria-hidden="true" />
            Nuovo budget
          </Button>
        </EmptyState>
      )}
      {dialog ? (
        <BudgetDialog {...dialog} onClose={() => setDialog(undefined)} />
      ) : null}
    </>
  );
}
