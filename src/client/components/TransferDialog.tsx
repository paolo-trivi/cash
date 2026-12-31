import { useState } from 'react';
import { localDate } from '@domain/dates';
import type { TransferInput } from '@domain/model';
import { api } from '@/lib/api';
import { useStore } from '@/lib/store';
import {
  ChoiceField,
  FormDialog,
  TextField,
  useAccountOptions,
} from './shared';
import { requireCents } from './TransactionDialog';

export function TransferDialog({ onClose }: { onClose: () => void }) {
  const { reload } = useStore();
  const accounts = useAccountOptions();
  const [from, setFrom] = useState(accounts[0]?.value ?? '');
  const [to, setTo] = useState(accounts[1]?.value ?? '');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(localDate());
  const [description, setDescription] = useState('Trasferimento');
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
        } satisfies TransferInput);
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
            setFrom(value);
          }}
        />
        <ChoiceField
          label="Al conto"
          options={accounts}
          value={to}
          onChange={(value) => {
            if (value === from) setFrom(to);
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
    </FormDialog>
  );
}
