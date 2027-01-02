import { useState } from 'react';
import { ArrowLeftRight, type LucideIcon } from 'lucide-react';
import type { Transaction } from '@domain/model';
import { Amount } from '@/components/Amount';
import { Button } from '@/components/ui/button';
import { CardAction } from '@/components/ui/card';
import { dateIt } from '@/lib/format';
import { CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

/**
 * Una domanda alla volta. Dopo una risposta l'elenco si accorcia e al suo
 * posto arriva la successiva; «Salta» la rimanda in fondo al giro.
 */
export function useQueue(items: Transaction[]) {
  const [skipped, setSkipped] = useState(0);
  const index = items.length ? skipped % items.length : 0;
  return {
    item: items[index],
    skip:
      items.length > 1 ? (
        <CardAction className="row-span-1 -my-2.5 -mr-3 flex items-center md:-my-1 md:-mr-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {index + 1} di {items.length}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Salta questa domanda"
            onClick={() => setSkipped(index + 1)}
          >
            Salta
          </Button>
        </CardAction>
      ) : null,
  };
}

/** Il movimento di cui si parla, con nome, data e conto sempre interi. */
export function QuestionRow({
  transaction,
  onOpen,
}: {
  transaction: Transaction;
  onOpen: () => void;
}) {
  const { accounts, categories } = useStore();
  const account = accounts.find((item) => item.id === transaction.accountId);
  return (
    <button
      type="button"
      className="flex w-full items-center gap-3 px-4 py-2 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted active:bg-muted/60"
      onClick={onOpen}
    >
      {transaction.transferId ? (
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
          <ArrowLeftRight aria-hidden="true" className="size-4" />
        </span>
      ) : (
        <CategoryTile
          categories={categories}
          id={transaction.categoryId}
          className="size-9"
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-medium wrap-anywhere max-md:text-[0.9375rem]">
          {transaction.description}
        </span>
        <span className="block text-xs text-pretty wrap-anywhere text-muted-foreground">
          {dateIt(transaction.date)}
          {account ? ` · ${account.name}` : null}
        </span>
      </span>
      <span className="shrink-0 font-medium tabular-nums">
        <Amount cents={transaction.amount} plus />
      </span>
    </button>
  );
}

/** Una risposta e, sotto, che cosa succede a sceglierla. */
export function Answer({
  icon: Icon,
  title,
  effect,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  effect: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="outline"
      className="h-auto min-h-14 w-full justify-start gap-3 px-3 py-2 text-left whitespace-normal max-md:h-auto max-md:px-3"
      onClick={onClick}
    >
      <Icon
        aria-hidden="true"
        className="size-5 text-accent dark:text-primary"
      />
      <span className="min-w-0 flex-1">
        <span className="block wrap-anywhere max-md:text-[0.9375rem]">
          {title}
        </span>
        <span className="block text-xs leading-snug font-normal text-pretty wrap-anywhere text-muted-foreground">
          {effect}
        </span>
      </span>
    </Button>
  );
}
