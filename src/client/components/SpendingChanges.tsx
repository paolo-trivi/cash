import type { Slice } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/ui/button';
import { CategoryTile } from '@/lib/icons';
import { type Change, CHANGES_SHOWN, spendingChanges } from '@/lib/overview';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

function ChangeList({ title, items }: { title: string; items: Change[] }) {
  const { categories } = useStore();
  if (!items.length) return null;
  const rest = items.slice(CHANGES_SHOWN);
  return (
    <section className="min-w-0">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      <ul className="divide-y">
        {items.slice(0, CHANGES_SHOWN).map((item) => (
          <li key={item.id} className="flex items-center gap-3 py-2.5">
            <CategoryTile
              categories={categories}
              id={item.id}
              className="size-8"
            />
            <span className="min-w-0 flex-1">
              <span className="block wrap-anywhere">{item.name}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                <Amount cents={item.now} />, prima{' '}
                <Amount cents={item.before} />
              </span>
            </span>
            <span className="shrink-0 font-medium tabular-nums">
              <Amount cents={item.diff} plus />
            </span>
          </li>
        ))}
      </ul>
      {rest.length ? (
        <p className="flex justify-between gap-3 border-t pt-2.5 text-sm text-muted-foreground tabular-nums">
          {rest.length === 1
            ? 'Un’altra categoria'
            : `Altre ${rest.length} categorie`}
          <span>
            <Amount
              cents={rest.reduce((sum, { diff }) => sum + diff, 0)}
              plus
            />
          </span>
        </p>
      ) : null}
    </section>
  );
}

/** Perché le uscite sono salite o scese: le categorie che pesano di più. */
export function SpendingChanges({
  than,
  now,
  before,
  exceptional,
  onClose,
}: {
  /** Il periodo del confronto, dopo «rispetto». */
  than: string;
  now: Slice[];
  before: Slice[];
  /** In uno dei due periodi c'è qualcosa che i totali non contano. */
  exceptional: boolean;
  onClose: () => void;
}) {
  const { more, less } = spendingChanges(now, before);
  return (
    <BottomSheet
      title={`Cosa è cambiato rispetto ${than}`}
      onClose={onClose}
      footer={
        <Button
          variant="outline"
          className="w-full md:w-auto"
          onClick={() => {
            onClose();
            navigate('/analisi');
          }}
        >
          Vedi in Analisi
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-x-12 gap-y-5 pt-1 pb-2 md:grid-cols-2">
        {more.length || less.length ? null : (
          <p>In ogni categoria hai speso le stesse cifre.</p>
        )}
        <ChangeList title="Hai speso di più in" items={more} />
        <ChangeList title="Hai speso di meno in" items={less} />
        {exceptional ? (
          <p className="text-xs text-muted-foreground md:col-span-2">
            Le spese eccezionali non sono contate.
          </p>
        ) : null}
      </div>
    </BottomSheet>
  );
}
