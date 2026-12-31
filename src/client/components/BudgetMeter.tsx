import { TriangleAlert } from 'lucide-react';
import type { BudgetProgress } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { ShareBar } from '@/components/charts';
import { CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

export function BudgetMeter({ item }: { item: BudgetProgress }) {
  const { categories } = useStore();
  const left = item.budget - item.spent;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-2">
        <CategoryTile categories={categories} id={item.categoryId} />
        <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
        <span className="tabular-nums">
          <Amount cents={item.spent} />
          <span className="text-muted-foreground">
            {' '}
            di <Amount cents={item.budget} />
          </span>
        </span>
      </div>
      <ShareBar
        value={item.spent}
        max={item.budget}
        className={left < 0 ? 'bg-destructive' : 'bg-primary'}
      />
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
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
      </p>
    </div>
  );
}
