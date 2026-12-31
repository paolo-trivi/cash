import type { ReactNode } from 'react';
import { ArrowLeftRight, EyeOff } from 'lucide-react';
import { cn } from 'cn';
import type { Transaction } from '@domain/model';
import { Amount } from '@/components/Amount';
import { dateIt } from '@/lib/format';
import { CategoryTag, CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

export function TransactionRow({
  transaction,
  showDate,
  leading,
  onOpen,
}: {
  transaction: Transaction;
  showDate?: boolean;
  leading?: ReactNode;
  onOpen: () => void;
}) {
  const { categories, accounts, members } = useStore();
  const { transferId, excluded, categoryId } = transaction;
  const category = categories.find((item) => item.id === categoryId);
  const details = [
    showDate ? dateIt(transaction.date) : null,
    transferId ? 'Trasferimento' : null,
    accounts.find((item) => item.id === transaction.accountId)?.name,
    members.find((item) => item.id === transaction.paidBy)?.name,
  ].filter(Boolean);
  return (
    <li className="flex items-center gap-3 px-4 hover:bg-muted/40">
      {leading}
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-sm py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {transferId ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted">
            <ArrowLeftRight aria-hidden="true" className="size-4" />
          </span>
        ) : (
          <CategoryTile
            categories={categories}
            id={categoryId}
            className="size-8"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {transaction.description}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            {transferId ? null : (
              <CategoryTag
                categories={categories}
                id={categoryId}
                className="max-w-2/3 shrink-0"
              >
                <span className="truncate">
                  {category?.name ?? 'Senza categoria'}
                </span>
              </CategoryTag>
            )}
            <span className="min-w-0 truncate">{details.join(' · ')}</span>
          </span>
        </span>
        {excluded ? (
          <EyeOff
            role="img"
            aria-label="Escluso dai totali"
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
    </li>
  );
}
