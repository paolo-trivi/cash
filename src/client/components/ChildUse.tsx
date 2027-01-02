import { useState } from 'react';
import { HandCoins, Heart, Undo2, Wallet } from 'lucide-react';
import { childDebts } from '@domain/children';
import type { ChildUse, Transaction } from '@domain/model';
import { scopeOf } from '@domain/owners';
import { Amount } from '@/components/Amount';
import { Answer, QuestionRow, useQueue } from '@/components/Question';
import { ChoiceField } from '@/components/shared';
import { TransactionDialog } from '@/components/TransactionDialog';
import { TransferDialog } from '@/components/TransferDialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { api } from '@/lib/api';
import { childQuestions } from '@/lib/overview';
import { useStore } from '@/lib/store';

/** Il figlio a cui è intestato il conto e quanto gli si deve restituire. */
export function useChildOf(accountId: string) {
  const { accounts, members, childMoves } = useStore();
  const account = accounts.find((item) => item.id === accountId);
  const member = members.find(
    (item) => item.child && item.id === account?.ownerId,
  );
  if (!account || !member) return undefined;
  const left = childDebts(childMoves, accounts).get(member.id)?.left ?? 0;
  return { account, name: member.name, id: member.id, left };
}
type Child = NonNullable<ReturnType<typeof useChildOf>>;

/** Di chi sono davvero i soldi, prima di prenderli. */
function OwnershipNote({ child }: { child: Child }) {
  const { inChildName } = child.account;
  return (
    <p className="rounded-lg bg-muted p-3 text-sm">
      {inChildName
        ? `Il conto è intestato a ${child.name}: sono soldi suoi, da usare nel suo interesse. Per somme importanti può servire il sì del giudice tutelare: chiedi prima a un esperto.`
        : inChildName === false
          ? `Sono soldi vostri, messi da parte per ${child.name}: il prestito è un impegno che prendete voi.`
          : `In Conti puoi indicare se questo conto è intestato a ${child.name} o se sono soldi vostri messi da parte.`}
    </p>
  );
}

/** Come si usano i soldi di un figlio. Vuoto: si decide dopo. */
export function ChildUseField({
  child,
  direction,
  expense,
  value,
  onChange,
}: {
  child: Child;
  /** `out`: escono dal suo conto. */
  direction: 'out' | 'in';
  /** Una spesa pagata dal suo conto, non un trasferimento. */
  expense?: boolean;
  value: ChildUse | '';
  onChange: (value: ChildUse | '') => void;
}) {
  const options: { value: ChildUse | ''; label: string }[] =
    direction === 'in'
      ? [
          { value: 'repaid', label: 'Restituzione di un prestito' },
          { value: 'own', label: 'Nuovi risparmi' },
        ]
      : [
          { value: 'own', label: `Per ${child.name}` },
          { value: 'loan', label: 'In prestito: li restituiamo' },
          { value: 'taken', label: 'Ripresi: non si restituiscono' },
        ];
  return (
    <div className="grid gap-2">
      <ChoiceField
        label={
          direction === 'in'
            ? 'Che soldi sono?'
            : `Come usate i soldi di ${child.name}?`
        }
        options={[
          ...options,
          ...(expense ? [] : [{ value: '', label: 'Decido dopo' }]),
        ]}
        value={value}
        onChange={(next) => onChange(next as ChildUse | '')}
      />
      {value === 'loan' || value === 'taken' ? (
        <OwnershipNote child={child} />
      ) : null}
      {expense && (value === 'loan' || value === 'taken') ? (
        <p className="text-xs text-muted-foreground">
          La spesa resta fra quelle di {child.name}: non compare nelle uscite
          della famiglia.
        </p>
      ) : null}
      {value === 'repaid' && child.left ? (
        <p className="text-xs text-muted-foreground">
          Restano da restituire <Amount cents={child.left} />. Se dai di più, il
          resto è risparmio.
        </p>
      ) : null}
    </div>
  );
}

/** Una alla volta: che cosa erano i soldi passati fra un figlio e i grandi. */
export function ChildUseCard() {
  const { accounts, childMoves, scope, act } = useStore();
  // La finestra ricorda il movimento su cui è stata aperta.
  const [editing, setEditing] = useState<Transaction>();
  const queue = useQueue(childQuestions(childMoves, accounts, scope));
  const item = editing ?? queue.item;
  const child = useChildOf(item?.accountId ?? '');
  if (!item || !child) return null;
  const incoming = item.amount > 0;
  const choose = (childUse: ChildUse, done: string) => () =>
    void act(
      () =>
        api('POST', '/transactions/bulk', {
          action: 'childUse',
          ids: [item.id],
          childUse,
        }),
      done,
    );
  return (
    <Card className="min-w-0 gap-2">
      <CardHeader>
        <CardTitle>
          {incoming
            ? `Restituite il prestito a ${child.name}?`
            : `Soldi presi da ${child.name}: come?`}
        </CardTitle>
        <CardDescription className="col-span-full">
          {incoming
            ? 'Così Cash sa quanto resta da restituire.'
            : 'Se sono in prestito, Cash ricorda quanto restituire.'}
        </CardDescription>
        {queue.skip}
      </CardHeader>
      <QuestionRow transaction={item} onOpen={() => setEditing(item)} />
      <CardContent className="grid grid-cols-1 gap-2">
        {incoming ? (
          <>
            <Answer
              icon={Undo2}
              title="Sì, restituiti"
              effect="Scendono i soldi ancora da restituire."
              onClick={choose('repaid', 'Segnati come restituiti')}
            />
            <Answer
              icon={Heart}
              title="Nuovi risparmi"
              effect={`Sono in più per ${child.name}: il prestito resta com’è.`}
              onClick={choose('own', 'Segnati come risparmi')}
            />
          </>
        ) : (
          <>
            <Answer
              icon={HandCoins}
              title="In prestito"
              effect="Cash ricorda quanto resta da restituire."
              onClick={choose('loan', 'Segnati in prestito')}
            />
            <Answer
              icon={Heart}
              title={`Per ${child.name}`}
              effect={`Spesi per ${child.name}: non c’è nulla da restituire.`}
              onClick={choose('own', `Segnati per ${child.name}`)}
            />
            <Answer
              icon={Wallet}
              title="Ripresi"
              effect="Tornano ai grandi: non si restituiscono."
              onClick={choose('taken', 'Segnati come ripresi')}
            />
          </>
        )}
      </CardContent>
      {editing ? (
        <TransactionDialog
          transaction={item}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </Card>
  );
}

/** Nella vista di un figlio: quanto gli deve la famiglia e perché. */
export function ChildLoanCard() {
  const { accounts, members, childMoves, scope } = useStore();
  const [repaying, setRepaying] = useState(false);
  const [editing, setEditing] = useState<Transaction>();
  const member = members.find(
    (item) => item.child && scopeOf(item.id) === scope,
  );
  const debt = member && childDebts(childMoves, accounts).get(member.id);
  if (!debt) return null;
  const active = (id: string | null | undefined) =>
    accounts.find((item) => item.id === id && !item.archived)?.id;
  const loan = debt.moves.findLast((item) => item.amount < 0)!;
  return (
    <Card className="min-w-0 gap-2">
      <CardHeader>
        <CardTitle>
          Da restituire: <Amount cents={debt.left} />
        </CardTitle>
        <CardDescription>
          Soldi di {member.name} in prestito, non compresi nel suo saldo
        </CardDescription>
      </CardHeader>
      <ul>
        {debt.moves.toReversed().map((item) => (
          <li key={item.id}>
            <QuestionRow transaction={item} onOpen={() => setEditing(item)} />
          </li>
        ))}
      </ul>
      <CardContent>
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => setRepaying(true)}
        >
          <Undo2 aria-hidden="true" />
          Restituisci
        </Button>
      </CardContent>
      {repaying ? (
        <TransferDialog
          start={{
            from: active(loan.transferAccountId),
            to: active(loan.accountId),
            amount: debt.left,
            description: `Restituzione a ${member.name}`,
          }}
          onClose={() => setRepaying(false)}
        />
      ) : null}
      {editing ? (
        <TransactionDialog
          transaction={editing}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </Card>
  );
}
