import { useState } from 'react';
import { ChevronRight, PiggyBank, Users } from 'lucide-react';
import { cn } from 'cn';
import {
  exchangeLines,
  exchanges,
  FAMILY,
  scopeOf,
  scopes,
  scopeTitle,
  SHARED,
} from '@domain/owners';
import { childDebts } from '@domain/children';
import { balances } from '@domain/summary';
import type { Transaction } from '@domain/model';
import { Amount } from '@/components/Amount';
import { BottomSheet } from '@/components/BottomSheet';
import { FilterChip } from '@/components/FilterChip';
import { LinkRow } from '@/components/LinkRow';
import { Segmented } from '@/components/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SelectField } from '@/components/ui/selection-field';
import { useIsMobile } from '@/hooks/use-mobile';
import { useStore } from '@/lib/store';

/**
 * In cima a ogni sezione che mostra solo i conti scelti: dice quali, e con un
 * tocco si torna a tutta la famiglia. In Movimenti lo fa il filtro dei conti.
 */
export function ViewChip({ onRemove }: { onRemove?: () => void }) {
  const { accounts, members, scope, setScope } = useStore();
  const chosen = scopes(accounts, members).find((item) => item.value === scope);
  return chosen ? (
    <FilterChip
      icon={Users}
      label={scopeTitle(chosen)}
      hint="Torna a Famiglia"
      action="remove"
      onClick={onRemove ?? (() => setScope(FAMILY))}
    />
  ) : null;
}

/** Tutta la famiglia o i conti di una persona. Con un solo intestatario non c'è. */
export function PersonPicker({
  compact,
}: {
  /** Sul telefono sempre un menu, che sta accanto al mese. */
  compact?: boolean;
}) {
  const { accounts, members, scope, setScope } = useStore();
  const isMobile = useIsMobile();
  const people = scopes(accounts, members);
  if (!people.length) return null;
  const options = [
    { value: FAMILY, label: 'Famiglia' },
    ...people.map((item) =>
      // Accanto al mese c'è poco posto, e il nome intero è scritto sopra.
      compact && isMobile && item.value === SHARED
        ? { ...item, label: 'In comune' }
        : item,
    ),
  ];
  // Oltre quattro, su un telefono i nomi non si leggerebbero; «Conti in
  // comune» occupa il posto di due.
  const size =
    options.length + (options.some(({ value }) => value === SHARED) ? 1 : 0);
  return (isMobile ? size : options.length) > 4 || (compact && isMobile) ? (
    <SelectField
      aria-label="Conti di"
      className={cn(
        'w-full min-w-32 md:w-auto',
        // Fondo pieno: sta sopra il campo di caratteri.
        compact &&
          'max-md:min-w-0 max-md:[&>select]:border-border max-md:[&>select]:bg-card max-md:[&>select]:pr-5 max-md:[&>select]:pl-2.5 max-md:[&>svg]:right-1',
      )}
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
  const people = scopes(accounts, members);
  const moved = exchanges(transactions, accounts, scope);
  // Per tutta la famiglia conta solo ciò che passa ai figli, se ce n'è.
  const groups = scope
    ? [{ name: '', lines: exchangeLines(moved, accounts, people, scope) }]
    : people.flatMap(({ value, label }) => {
        const item = moved.find((entry) => entry.scope === value);
        return item
          ? {
              name: label,
              lines: [
                { label: 'Presi', cents: item.received },
                { label: 'Dati', cents: item.given },
              ].filter(({ cents }) => cents),
            }
          : [];
      });
  if (!groups.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>
          {scope
            ? 'Soldi dati e ricevuti in famiglia'
            : 'Messi da parte per i figli'}
        </CardTitle>
        <CardDescription>
          {dates ? `${dates}, non contano` : 'Non contano'} in entrate e uscite
        </CardDescription>
      </CardHeader>
      <CardContent>
        {moved.length ? (
          <ul className="grid grid-cols-1 gap-3">
            {groups.map(({ name, lines }) => (
              <li key={name} className="grid gap-1">
                {name ? (
                  <span className="truncate font-medium">{name}</span>
                ) : null}
                {lines.map(({ label, cents }) => (
                  <span key={label} className="flex justify-between gap-3">
                    <span className="min-w-0 wrap-anywhere text-muted-foreground">
                      {label}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">
                      <Amount cents={cents} />
                    </span>
                  </span>
                ))}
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

/** I figli che hanno un conto, con il totale e il debito di ognuno. */
export function useChildren() {
  const { accounts, childMoves, members } = useStore();
  const debts = childDebts(childMoves, accounts);
  return members
    .filter((member) => member.child)
    .flatMap((member) => {
      const own = accounts.filter((item) => item.ownerId === member.id);
      return own.length
        ? {
            id: member.id,
            name: member.name,
            net: balances(own).net,
            left: debts.get(member.id)?.left ?? 0,
          }
        : [];
    });
}

/** Un tocco su un figlio apre la sua vista. */
function ChildrenList({ onPick }: { onPick?: () => void }) {
  const { setScope } = useStore();
  return (
    <ul className="grid grid-cols-1 gap-1">
      {useChildren().map(({ id, name, net, left }) => (
        <li key={id}>
          <button
            type="button"
            className="flex min-h-[2.75rem] w-full items-center gap-2 rounded-sm py-1.5 text-left outline-none active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              onPick?.();
              setScope(scopeOf(id));
              scrollTo({ top: 0 });
            }}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{name}</span>
              {left ? (
                <span className="block text-xs text-muted-foreground">
                  Da restituire: <Amount cents={left} />
                </span>
              ) : null}
            </span>
            <span className="font-medium tabular-nums">
              <Amount cents={net} />
            </span>
            <ChevronRight
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Il denaro dei figli, accanto a quello della famiglia che non lo comprende. */
export function ChildrenCard() {
  const { scope } = useStore();
  const children = useChildren();
  if (scope || !children.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Soldi dei figli</CardTitle>
        <CardDescription>Non sono compresi nei vostri totali</CardDescription>
      </CardHeader>
      <CardContent>
        <ChildrenList />
      </CardContent>
    </Card>
  );
}

/** Nella Panoramica una riga sola; con più figli si sceglie quale aprire. */
export function ChildrenRow() {
  const { scope, setScope } = useStore();
  const [open, setOpen] = useState(false);
  const children = useChildren();
  if (scope || !children.length) return null;
  const sum = (key: 'net' | 'left') =>
    children.reduce((total, item) => total + item[key], 0);
  const left = sum('left');
  return (
    <>
      <LinkRow
        icon={PiggyBank}
        title="Soldi dei figli"
        dialog={children.length > 1}
        value={<Amount cents={sum('net')} />}
        onClick={() => {
          if (children.length > 1) return setOpen(true);
          setScope(scopeOf(children[0]!.id));
          scrollTo({ top: 0 });
        }}
      >
        {left ? (
          <>
            Da restituire <Amount cents={left} />
          </>
        ) : (
          'A parte dai vostri totali'
        )}
      </LinkRow>
      {open ? (
        <BottomSheet title="Soldi dei figli" onClose={() => setOpen(false)}>
          <p className="pb-2 text-sm text-muted-foreground">
            Non sono compresi nei vostri totali. Scegli di chi vedere i conti.
          </p>
          <ChildrenList onPick={() => setOpen(false)} />
        </BottomSheet>
      ) : null}
    </>
  );
}
