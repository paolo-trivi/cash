import { TriangleAlert } from 'lucide-react';
import type { BudgetProgress } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { ShareBar } from '@/components/charts';
import { CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

/** La barra di un budget, con una tacca a che punto è il mese. */
export function BudgetBar({
  spent,
  budget,
  today,
}: {
  spent: number;
  budget: number;
  /** Quanto del mese è passato, da 0 a 100. */
  today?: number;
}) {
  return (
    <span className="relative block">
      <ShareBar
        value={spent}
        max={budget}
        className={spent > budget ? 'bg-destructive' : 'bg-primary'}
      />
      {today === undefined ? null : (
        <span
          aria-hidden="true"
          data-slot="budget-today"
          className="absolute -inset-y-[3px] w-0.5 -translate-x-full rounded-full bg-muted-foreground ring-1 ring-card"
          style={{ left: `${today}%` }}
        />
      )}
    </span>
  );
}

export function BudgetMeter({
  item,
  today,
}: {
  item: BudgetProgress;
  today?: number;
}) {
  const { categories } = useStore();
  const left = item.budget - item.spent;
  return (
    <span className="grid gap-1.5">
      {/* Se il nome non ci sta, gli importi vanno a capo. */}
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <CategoryTile categories={categories} id={item.categoryId} />
        <span className="min-w-20 flex-1 font-medium break-words">
          {item.name}
        </span>
        <span className="ml-auto tabular-nums">
          <Amount cents={item.spent} />
          <span className="text-muted-foreground">
            {' '}
            di <Amount cents={item.budget} />
          </span>
        </span>
      </span>
      <BudgetBar spent={item.spent} budget={item.budget} today={today} />
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {left < 0 ? (
          <>
            <TriangleAlert aria-hidden="true" className="size-3.5" />
            Superato di <Amount cents={-left} />
          </>
        ) : (
          <>
            Restano <Amount cents={left} />
          </>
        )}
      </span>
    </span>
  );
}
