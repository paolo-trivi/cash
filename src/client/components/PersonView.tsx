import { ChevronRight } from 'lucide-react';
import { exchanges, FAMILY, scopeOf, scopes } from '@domain/owners';
import { childDebts } from '@domain/children';
import { balances } from '@domain/summary';
import type { Transaction } from '@domain/model';
import { Amount } from '@/components/Amount';
import { Segmented } from '@/components/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SelectField } from '@/components/ui/selection-field';
import { useStore } from '@/lib/store';

/** Tutta la famiglia o i conti di una persona. Con un solo intestatario non c'è. */
export function PersonPicker() {
  const { accounts, members, scope, setScope } = useStore();
  const people = scopes(accounts, members);
  if (!people.length) return null;
  const options = [{ value: FAMILY, label: 'Famiglia' }, ...people];
  // Oltre quattro, su un telefono i nomi non si leggerebbero.
  return options.length > 4 ? (
    <SelectField
      aria-label="Conti di"
      className="w-full min-w-32 md:w-auto"
      options={options}
      value={scope}
      onValueChange={setScope}
    />
  ) : (
    <div className="max-md:w-full">
      <Segmented
        label="Conti di"
        hideLabel
        options={options}
        value={scope}
        onChange={setScope}
      />
    </div>
  );
}

/** I soldi passati fra la persona scelta e gli altri: non sono entrate né uscite. */
export function ExchangeCard({
  transactions,
  dates,
}: {
  transactions: Transaction[];
  /** Il periodo, dove non si vede già accanto. */
  dates?: string;
}) {
  const { accounts, members, scope } = useStore();
  const moved = new Map(
    exchanges(transactions, accounts, scope).map((item) => [item.scope, item]),
  );
  const people = scopes(accounts, members).filter((item) =>
    moved.has(item.value),
  );
  // Per tutta la famiglia conta solo ciò che passa ai figli, se ce n'è.
  if (!scope && !people.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>
          {scope ? 'Passati in famiglia' : 'Messi da parte per i figli'}
        </CardTitle>
        <CardDescription>
          {dates ? `${dates}, non contano` : 'Non contano'} in entrate e uscite
        </CardDescription>
      </CardHeader>
      <CardContent>
        {people.length ? (
          <ul className="grid grid-cols-1 gap-3">
            {people.map(({ value, label }) => (
              <li key={value} className="grid gap-1">
                <span className="truncate font-medium">{label}</span>
                {(
                  [
                    [scope ? 'Ricevuti' : 'Presi', moved.get(value)!.received],
                    ['Dati', moved.get(value)!.given],
                  ] as const
                ).map(([name, cents]) =>
                  cents ? (
                    <span key={name} className="flex justify-between gap-3">
                      <span className="text-muted-foreground">{name}</span>
                      <span className="font-medium tabular-nums">
                        <Amount cents={cents} />
                      </span>
                    </span>
                  ) : null,
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            Nessun passaggio di denaro nel periodo.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** Il denaro dei figli, accanto a quello della famiglia che non lo comprende. */
export function ChildrenCard() {
  const { accounts, childMoves, members, scope, setScope } = useStore();
  const debts = childDebts(childMoves, accounts);
  const children = members.filter(
    (member) =>
      member.child && accounts.some((item) => item.ownerId === member.id),
  );
  if (scope || !children.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Soldi dei figli</CardTitle>
        <CardDescription>Non sono compresi nei vostri totali</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid grid-cols-1 gap-1">
          {children.map((member) => (
            <li key={member.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-sm py-1.5 text-left outline-none active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  setScope(scopeOf(member.id));
                  scrollTo({ top: 0 });
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {member.name}
                  </span>
                  {debts.has(member.id) ? (
                    <span className="block text-xs text-muted-foreground">
                      Da restituire:{' '}
                      <Amount cents={debts.get(member.id)!.left} />
                    </span>
                  ) : null}
                </span>
                <span className="font-medium tabular-nums">
                  <Amount
                    cents={
                      balances(
                        accounts.filter((item) => item.ownerId === member.id),
                      ).net
                    }
                  />
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
              </button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
