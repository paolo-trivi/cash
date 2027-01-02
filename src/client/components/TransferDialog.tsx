import { useState } from 'react';
import { localDate } from '@domain/dates';
import type {
  ChildUse,
  Transaction,
  TransferCreate,
  TransferResult,
} from '@domain/model';
import { plainEuro } from '@domain/money';
import { api } from '@/lib/api';
import { amountProblem, descriptionProblem } from '@/lib/fields';
import { useStore } from '@/lib/store';
import {
  ChoiceField,
  FormDialog,
  TextField,
  useAccountOptions,
} from './shared';
import { ChildUseField, useChildOf } from './ChildUse';
import { CheckField, requireCents } from './TransactionDialog';
import { Amount } from './Amount';
import { dateIt } from '@/lib/format';

export function TransferDialog({
  start,
  onClose,
}: {
  /** Le prime scelte; un conto assente resta quello proposto. */
  start?: { from?: string; to?: string; amount: number; description: string };
  onClose: () => void;
}) {
  const { act, reload } = useStore();
  // Uno per finestra: riprovare dopo una risposta persa non lo raddoppia.
  const [transferId] = useState(() => crypto.randomUUID());
  const accounts = useAccountOptions();
  const other = (id?: string) =>
    accounts.find((item) => item.value !== id)?.value ?? '';
  const [from, setFrom] = useState(start?.from ?? other(start?.to));
  const [to, setTo] = useState(start?.to ?? other(from));
  const [amount, setAmount] = useState(start ? plainEuro(start.amount) : '');
  const [date, setDate] = useState(localDate());
  const [description, setDescription] = useState(
    start?.description ?? 'Trasferimento',
  );
  const giver = useChildOf(from);
  const taker = useChildOf(to);
  const [chosen, setChosen] = useState<ChildUse | ''>();
  // Conta solo ciò che passa fra un figlio e i grandi.
  const question =
    giver && !taker
      ? { child: giver, direction: 'out' as const }
      : taker?.left && !giver
        ? { child: taker, direction: 'in' as const }
        : undefined;
  const childUse = chosen ?? (question?.direction === 'in' ? 'repaid' : 'loan');
  // Movimenti già presenti che il trasferimento ha preso con sé.
  const [linked, setLinked] = useState<TransferResult['linked']>();
  const [apart, setApart] = useState<string[]>([]);
  if (linked)
    return (
      <FormDialog
        // Una finestra nuova: quello che si era scritto è già salvato.
        key="salvato"
        title="Trasferimento salvato"
        description={
          linked.length > 1
            ? 'Questi movimenti c’erano già: ora sono l’uscita e l’entrata del trasferimento, e non contano nei totali.'
            : 'Questo movimento c’era già: ora fa parte del trasferimento e non conta nei totali.'
        }
        submitLabel="Va bene"
        hideCancel
        onSubmit={async () => {
          if (apart.length)
            await api('POST', `/transfers/${transferId}/separate`, {
              ids: apart,
              date,
              description,
            });
          await reload();
        }}
        onClose={() => {
          void reload();
          onClose();
        }}
      >
        {linked.map((item) => (
          <div key={item.id} className="grid gap-2 rounded-lg border p-3">
            <p className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-medium">
                {item.description}
              </span>
              <Amount cents={item.amount} plus />
            </p>
            <p className="text-xs text-muted-foreground">
              {dateIt(item.date)} ·{' '}
              {accounts.find((account) => account.value === item.accountId)
                ?.label ?? 'Altro conto'}
            </p>
            <CheckField
              label="È lo stesso movimento"
              checked={!apart.includes(item.id)}
              onChange={(same) =>
                setApart((now) =>
                  same ? now.filter((id) => id !== item.id) : [...now, item.id],
                )
              }
            />
          </div>
        ))}
        <p className="text-sm text-muted-foreground">
          Togli la spunta se è un’altra cosa: torna com’era e il trasferimento
          resta.
        </p>
      </FormDialog>
    );
  return (
    <FormDialog
      title="Nuovo trasferimento"
      description="Uno spostamento tra i tuoi conti: non conta come entrata né come uscita."
      disabled={accounts.length < 2}
      onSubmit={async () => {
        const result = await api<TransferResult>('POST', '/transfers', {
          date,
          description,
          amount: requireCents(amount),
          fromAccountId: from,
          toAccountId: to,
          notes: '',
          ...(question && childUse ? { childUse } : {}),
          id: transferId,
        } satisfies TransferCreate);
        if (result.linked.length) {
          // Senza ricaricare: la scheda che ha aperto la finestra può sparire.
          setLinked(result.linked);
          return false;
        }
        await act(async () => {}, 'Trasferimento aggiunto', {
          action: async () => {
            const rows = await api<Transaction[]>(
              'GET',
              `/transactions?from=${date}&to=${date}`,
            );
            const ids = rows
              .filter((item) => item.transferId === transferId)
              .map((item) => item.id);
            if (ids.length)
              await api('POST', '/transactions/bulk', {
                action: 'delete',
                ids,
              });
          },
          done: 'Trasferimento eliminato',
        });
      }}
      onClose={onClose}
    >
      {accounts.length < 2 ? (
        <p role="alert">
          Per un trasferimento servono due conti: creane un altro in Conti.
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ChoiceField
          label="Dal conto"
          options={accounts}
          value={from}
          onChange={(value) => {
            // Scegliere lo stesso conto scambia i due lati.
            if (value === to) setTo(from);
            setChosen(undefined);
            setFrom(value);
          }}
        />
        <ChoiceField
          label="Al conto"
          options={accounts}
          value={to}
          onChange={(value) => {
            if (value === from) setFrom(to);
            setChosen(undefined);
            setTo(value);
          }}
        />
        <TextField
          label="Importo (€)"
          value={amount}
          onChange={setAmount}
          problem={amountProblem(amount)}
          inputMode="decimal"
          placeholder="0,00"
          required
        />
        <TextField
          label="Data"
          type="date"
          value={date}
          onChange={setDate}
          required
        />
      </div>
      <TextField
        label="Descrizione"
        value={description}
        onChange={setDescription}
        problem={descriptionProblem(description, 'Risparmi')}
        maxLength={500}
        required
      />
      {question ? (
        <ChildUseField {...question} value={childUse} onChange={setChosen} />
      ) : null}
    </FormDialog>
  );
}
