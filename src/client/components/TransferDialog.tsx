import { useState } from 'react';
import { localDate } from '@domain/dates';
import type { ChildUse, TransferCreate } from '@domain/model';
import { plainEuro } from '@domain/money';
import { api } from '@/lib/api';
import { useStore } from '@/lib/store';
import {
  ChoiceField,
  FormDialog,
  TextField,
  useAccountOptions,
} from './shared';
import { ChildUseField, useChildOf } from './ChildUse';
import { requireCents } from './TransactionDialog';

export function TransferDialog({
  start,
  onClose,
}: {
  /** Le prime scelte; un conto assente resta quello proposto. */
  start?: { from?: string; to?: string; amount: number; description: string };
  onClose: () => void;
}) {
  const { reload } = useStore();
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
  return (
    <FormDialog
      title="Nuovo trasferimento"
      description="Sposta denaro fra due conti senza contarlo come entrata o uscita."
      disabled={accounts.length < 2}
      onSubmit={async () => {
        await api('POST', '/transfers', {
          date,
          description,
          amount: requireCents(amount),
          fromAccountId: from,
          toAccountId: to,
          notes: '',
          ...(question && childUse ? { childUse } : {}),
          id: transferId,
        } satisfies TransferCreate);
        await reload();
      }}
      onClose={onClose}
    >
      {accounts.length < 2 ? (
        <p role="alert">Servono almeno due conti attivi.</p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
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
        maxLength={500}
        required
      />
      {question ? (
        <ChildUseField {...question} value={childUse} onChange={setChosen} />
      ) : null}
    </FormDialog>
  );
}
