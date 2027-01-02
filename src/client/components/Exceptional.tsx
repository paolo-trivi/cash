import { useState } from 'react';
import { Check, ChevronRight, Repeat, Sparkles } from 'lucide-react';
import { localDate, nextOccurrence } from '@domain/dates';
import type { Transaction } from '@domain/model';
import { exceptionalTransactions } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { EventField } from '@/components/EventField';
import { Answer, QuestionRow, useQueue } from '@/components/Question';
import { RecurringDialog } from '@/components/RecurringDialog';
import { FormDialog, NotesField } from '@/components/shared';
import { TransactionDialog } from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { api } from '@/lib/api';
import { movements } from '@/lib/format';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

/** Segna interi movimenti come eccezionali. */
export function ExceptionalDialog({
  ids,
  onClose,
}: {
  ids: string[];
  onClose: () => void;
}) {
  const { act } = useStore();
  const [event, setEvent] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <FormDialog
      title={ids.length === 1 ? 'Capita di rado' : 'Segna come eccezionali'}
      description="Resta nel saldo, ma non conta in entrate, uscite, medie e budget."
      submitLabel="Conferma"
      onSubmit={async () => {
        const done = await act(
          () =>
            api('POST', '/transactions/bulk', {
              action: 'exceptional',
              ids,
              exceptional: true,
              event,
              notes,
            }),
          ids.length === 1
            ? 'Segnato come eccezionale'
            : 'Segnati come eccezionali',
        );
        if (!done) return false;
      }}
      onClose={onClose}
    >
      <EventField value={event} onChange={setEvent} />
      <NotesField value={notes} onChange={setNotes} />
    </FormDialog>
  );
}

/** Una alla volta: «tornerà?» per le spese grandi fuori dalle scadenze. */
export function UnusualCard({ items }: { items: Transaction[] }) {
  const { act } = useStore();
  const queue = useQueue(items);
  // La finestra ricorda la spesa su cui è stata aperta: se l'elenco cambia
  // mentre è aperta, non si salva su un'altra.
  const [open, setOpen] = useState<{
    dialog: 'once' | 'again' | 'edit';
    item: Transaction;
  }>();
  const item = open?.item ?? queue.item;
  if (!item) return null;
  const dialog = open?.dialog;
  const setDialog = (next: 'once' | 'again' | 'edit') =>
    setOpen({ dialog: next, item });
  const close = () => setOpen(undefined);
  const today = localDate();
  const day = Number(item.date.slice(8));
  let nextDate = item.date;
  while (nextDate <= today) nextDate = nextOccurrence(nextDate, 'yearly', day);
  return (
    <Card className="min-w-0 gap-2">
      <CardHeader>
        <CardTitle>Questa spesa tornerà?</CardTitle>
        <CardDescription className="col-span-full">
          È una spesa grande: dillo a Cash, così i conti del mese restano
          giusti.
        </CardDescription>
        {queue.skip}
      </CardHeader>
      <QuestionRow transaction={item} onOpen={() => setDialog('edit')} />
      <CardContent className="grid grid-cols-1 gap-2">
        <Answer
          icon={Sparkles}
          title="Capita di rado"
          effect="Resta nel saldo, ma non pesa su uscite, medie e budget."
          onClick={() => setDialog('once')}
        />
        <Answer
          icon={Repeat}
          title="Si ripete"
          effect="Diventa una scadenza: Cash aspetta già la prossima."
          onClick={() => setDialog('again')}
        />
        <Answer
          icon={Check}
          title="È normale"
          effect="Conta come le altre spese. Non cambia nulla."
          onClick={() =>
            void act(
              () =>
                api('POST', '/transactions/bulk', {
                  action: 'exceptional',
                  ids: [item.id],
                  exceptional: false,
                  event: null,
                }),
              'Resta nei conteggi',
            )
          }
        />
      </CardContent>
      {dialog === 'once' ? (
        <ExceptionalDialog ids={[item.id]} onClose={close} />
      ) : null}
      {dialog === 'again' ? (
        <RecurringDialog
          start={{
            description: item.description,
            amount: item.amount,
            accountId: item.accountId,
            categoryId: item.categoryId,
            paidBy: item.paidBy,
            frequency: 'yearly',
            nextDate,
            matchText: item.description.replaceAll(',', ' '),
          }}
          paid={item.id}
          onClose={close}
        />
      ) : null}
      {dialog === 'edit' ? (
        <TransactionDialog transaction={item} onClose={close} />
      ) : null}
    </Card>
  );
}

/** Ciò che i totali del periodo non contano, così il conto torna con il saldo. */
export function ExceptionalCard({
  transactions,
  path,
}: {
  transactions: Transaction[];
  /** Dove si vedono questi movimenti. */
  path: string;
}) {
  const { categories, events } = useStore();
  const items = exceptionalTransactions(transactions, categories);
  if (!items.length) return null;
  const groups = new Map<
    string,
    { name: string; amount: number; count: number; total?: number }
  >();
  for (const item of items) {
    const key = item.event?.toLowerCase() ?? item.id;
    const group = groups.get(key) ?? {
      name: item.event ?? item.description,
      amount: 0,
      count: 0,
      total: events.find((entry) => entry.name.toLowerCase() === key)?.amount,
    };
    group.amount += item.amount;
    group.count++;
    groups.set(key, group);
  }
  const list = [...groups].sort(
    ([, a], [, b]) => Math.abs(b.amount) - Math.abs(a.amount),
  );
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Eccezionali, a parte</CardTitle>
        <CardDescription>
          <Amount
            cents={items.reduce((sum, item) => sum + item.amount, 0)}
            plus
          />{' '}
          nel saldo, non nei conteggi
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <ul className="grid grid-cols-1 gap-3">
          {list.map(([key, { name, amount, count, total }]) => (
            <li key={key} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                <span className="block truncate font-medium">{name}</span>
                {count > 1 || (total !== undefined && total !== amount) ? (
                  <span className="block text-xs text-muted-foreground">
                    {movements(count)}
                    {total !== undefined && total !== amount ? (
                      <>
                        {' '}
                        · in tutto <Amount cents={total} plus />
                      </>
                    ) : null}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 font-medium tabular-nums">
                <Amount cents={amount} plus />
              </span>
            </li>
          ))}
        </ul>
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start max-md:-ml-3"
          onClick={() => navigate(path)}
        >
          Vedi i movimenti
          <ChevronRight aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  );
}
