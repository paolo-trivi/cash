import { useState } from 'react';
import { Gauge, Plus } from 'lucide-react';
import type { BudgetInput } from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import { budgetProgress } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { ShareBar } from '@/components/charts';
import { BudgetMeter } from '@/components/BudgetMeter';
import {
  CategoryField,
  EmptyState,
  FormDialog,
  MonthPicker,
  PageHeader,
  TextField,
} from '@/components/shared';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api';
import { monthIt } from '@/lib/format';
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
  const { budgets, categories, counted, month } = useStore();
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
      {progress.length ? (
        <Card className="gap-0 pb-1">
          <CardContent className="grid gap-2 border-b pb-4">
            <p className="flex items-baseline justify-between gap-3">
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
            <ShareBar
              value={total('spent')}
              max={total('budget')}
              className={
                total('spent') > total('budget')
                  ? 'bg-destructive'
                  : 'bg-primary'
              }
            />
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
                  <BudgetMeter item={item} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <EmptyState
          icon={Gauge}
          title="Nessun budget"
          description="Imposta un limite mensile per una categoria: quello di una categoria principale comprende le sue sottocategorie."
        />
      )}
      {dialog ? (
        <BudgetDialog {...dialog} onClose={() => setDialog(undefined)} />
      ) : null}
    </>
  );
}
