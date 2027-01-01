import { Clock3 } from 'lucide-react';
import { localDate } from '@domain/dates';
import type { Account } from '@domain/model';
import { Amount } from '@/components/Amount';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { dateShort } from '@/lib/format';
import { useStore } from '@/lib/store';

/**
 * La differenza fra il saldo e ciò che si può davvero spendere. Se la banca non
 * la comunica non si mostra nulla.
 */
export function SpendableNote({ account }: { account: Account }) {
  const row = useStore().automation.bankAccounts.find(
    (item) => item.accountId === account.id,
  );
  if (!row) return null;
  const { balance, spendable, pending } = row;
  // Di una carta la banca dà il credito residuo, che non è un saldo.
  const held =
    account.kind !== 'card' && balance !== null && spendable !== null
      ? balance - spendable
      : 0;
  const sum = pending.reduce((total, item) => total + item.amount, 0);
  if (held > 0)
    return (
      <p className="text-xs">
        In sospeso <Amount cents={-held} /> · spendibili{' '}
        <Amount cents={spendable!} />
      </p>
    );
  return sum ? (
    <p className="text-xs">
      In sospeso <Amount cents={sum} />
    </p>
  ) : null;
}

/** I pagamenti che la banca non ha ancora registrato, separati dai movimenti. */
export function PendingPayments({ accounts }: { accounts: Account[] }) {
  const { automation } = useStore();
  const rows = automation.bankAccounts
    .flatMap(({ accountId, pending }) => {
      const account = accounts.find((item) => item.id === accountId);
      return account ? pending.map((item) => ({ ...item, account })) : [];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!rows.length) return null;
  return (
    <Card className="gap-3 border-dashed pb-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock3 aria-hidden="true" className="size-4" />
          In sospeso
        </CardTitle>
        <CardDescription>
          La banca non li ha ancora registrati. Non contano nel saldo e nei
          totali: entreranno da soli tra i movimenti quando li registra.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <ul className="divide-y border-t">
          {rows.map((item, index) => (
            <li
              key={index}
              className="flex items-center gap-3 px-4 py-2.5 text-muted-foreground"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {item.description}
                </span>
                <span className="block truncate text-xs">
                  {dateShort(item.date, localDate())} · {item.account.name}
                </span>
              </span>
              <span className="shrink-0 tabular-nums">
                <Amount cents={item.amount} plus />
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
