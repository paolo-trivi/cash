import type { ReactNode } from 'react';
import { ArrowLeftRight, EyeOff, Sparkles } from 'lucide-react';
import { cn } from 'cn';
import { CHILD_USE_LABELS } from '@domain/children';
import { localDate } from '@domain/dates';
import type { Transaction } from '@domain/model';
import { reversalOf } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { dateShort } from '@/lib/format';
import { CategoryTag, CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

export function TransactionRow({
  transaction,
  showDate,
  leading,
  footer,
  onOpen,
}: {
  transaction: Transaction;
  showDate?: boolean;
  leading?: ReactNode;
  /** Una domanda su questo movimento, sotto la riga e fuori dal suo pulsante. */
  footer?: ReactNode;
  onOpen: () => void;
}) {
  const { categories, accounts, members } = useStore();
  const { transferId, excluded, categoryId, childUse } = transaction;
  const category = categories.find((item) => item.id === categoryId);
  const details = [
    showDate ? dateShort(transaction.date, localDate()) : null,
    childUse && childUse !== 'own'
      ? CHILD_USE_LABELS[childUse]
      : transferId
        ? 'Trasferimento'
        : transaction.event,
    // Un accredito in una categoria di spesa riduce la spesa, e va detto.
    transferId || excluded ? null : reversalOf(categories, transaction),
    accounts.find((item) => item.id === transaction.accountId)?.name,
    members.find((item) => item.id === transaction.paidBy)?.name,
  ].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-x-3 px-4 hover:bg-muted/40 active:bg-muted/60">
      {leading}
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-sm py-2.5 text-left max-md:py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {transferId ? (
          <span className="grid size-8 shrink-0 max-md:size-9 place-items-center rounded-lg bg-muted">
            <ArrowLeftRight aria-hidden="true" className="size-4" />
          </span>
        ) : (
          <CategoryTile
            categories={categories}
            id={categoryId}
            className="size-8 max-md:size-9"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-medium wrap-anywhere max-md:text-[0.9375rem]">
            {transaction.description}
          </span>
          {/* Ciò che non sta accanto alla categoria scende sotto, intero. */}
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            {transferId ? null : (
              <CategoryTag
                categories={categories}
                id={categoryId}
                className="rounded-xl wrap-anywhere"
              >
                {category?.name ?? 'Senza categoria'}
              </CategoryTag>
            )}
            <span className="min-w-0 wrap-anywhere">{details.join(' · ')}</span>
          </span>
        </span>
        {excluded ? (
          <EyeOff
            role="img"
            aria-label="Escluso dai totali"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : transaction.exceptional && !transferId ? (
          <Sparkles
            role="img"
            aria-label="Eccezionale"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : null}
        <span
          className={cn(
            'shrink-0 font-medium tabular-nums',
            (excluded || transferId) && 'text-muted-foreground',
          )}
        >
          <Amount cents={transaction.amount} plus />
        </span>
      </button>
      {footer}
    </li>
  );
}
