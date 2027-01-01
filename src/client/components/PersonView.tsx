import { exchanges, FAMILY, scopes } from '@domain/owners';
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
}: {
  transactions: Transaction[];
}) {
  const { accounts, members, scope } = useStore();
  if (!scope) return null;
  const moved = new Map(
    exchanges(transactions, accounts, scope).map((item) => [item.scope, item]),
  );
  const people = scopes(accounts, members).filter((item) =>
    moved.has(item.value),
  );
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Passati in famiglia</CardTitle>
        <CardDescription>Non contano in entrate e uscite</CardDescription>
      </CardHeader>
      <CardContent>
        {people.length ? (
          <ul className="grid grid-cols-1 gap-3">
            {people.map(({ value, label }) => (
              <li key={value} className="grid gap-1">
                <span className="truncate font-medium">{label}</span>
                {(
                  [
                    ['Ricevuti', moved.get(value)!.received],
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
