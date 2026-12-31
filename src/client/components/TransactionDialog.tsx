import { useId, useState } from 'react';
import { ArrowLeftRight, Trash2, Unlink } from 'lucide-react';
import { localDate } from '@domain/dates';
import type { Transaction, TransactionInput } from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import { matchRule } from '@domain/rules';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { useStore } from '@/lib/store';
import {
  CategoryField,
  ChoiceField,
  ConfirmDialog,
  FormDialog,
  TextField,
  useAccountOptions,
  useMemberOptions,
} from './shared';

export function CheckField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} />
      <FieldLabel htmlFor={id} className="font-normal">
        {label}
      </FieldLabel>
    </Field>
  );
}

export const requireCents = (text: string): number => {
  const cents = parseEuro(text);
  if (!cents || cents < 0)
    throw new Error('Scrivi un importo maggiore di zero, per esempio 12,50.');
  return cents;
};

export function TransactionDialog({
  transaction,
  onClose,
}: {
  /** Assente per un movimento nuovo. */
  transaction?: Transaction;
  onClose: () => void;
}) {
  const { me, rules, accounts, act } = useStore();
  const memberOptions = useMemberOptions('Non indicato');
  const accountOptions = useAccountOptions(transaction?.accountId);
  const [direction, setDirection] = useState(
    transaction && transaction.amount > 0 ? 'income' : 'expense',
  );
  const [amount, setAmount] = useState(
    transaction ? plainEuro(Math.abs(transaction.amount)) : '',
  );
  const [date, setDate] = useState(transaction?.date ?? localDate());
  const [description, setDescription] = useState(
    transaction?.description ?? '',
  );
  const [accountId, setAccountId] = useState(
    transaction?.accountId ??
      // Il proprio conto, altrimenti quello della famiglia.
      accounts.find((item) => !item.archived && item.ownerId === me.id)?.id ??
      accountOptions[0]?.value ??
      '',
  );
  const [chosenCategory, setChosenCategory] = useState<string | undefined>(
    transaction ? (transaction.categoryId ?? '') : undefined,
  );
  const [paidBy, setPaidBy] = useState(
    transaction ? (transaction.paidBy ?? '') : me.id,
  );
  const [notes, setNotes] = useState(transaction?.notes ?? '');
  const [excluded, setExcluded] = useState(transaction?.excluded ?? false);
  const [remember, setRemember] = useState(false);
  const [ruleText, setRuleText] = useState<string>();
  const [counterpart, setCounterpart] = useState('');
  const [deleting, setDeleting] = useState(false);
  const notesId = useId();

  // Finché non si sceglie una categoria vale quella delle regole.
  const categoryId = chosenCategory ?? matchRule(description, rules) ?? '';
  const linked = transaction?.transferId ?? null;
  const canRemember =
    !linked && categoryId && matchRule(description, rules) !== categoryId;

  const save = async () => {
    const cents = requireCents(amount);
    const input: TransactionInput = {
      date,
      description,
      amount: direction === 'expense' ? -cents : cents,
      accountId,
      categoryId: categoryId || null,
      paidBy: paidBy || null,
      notes,
      excluded,
    };
    if (transaction) await api('PUT', `/transactions/${transaction.id}`, input);
    else await api('POST', '/transactions', input);
    // Il movimento è salvato: un errore sulle regole non deve ripeterlo.
    await act(
      async () => {
        if (canRemember && remember)
          await api('POST', '/rules', {
            matchText: ruleText ?? description,
            categoryId,
          });
      },
      transaction ? 'Movimento aggiornato' : 'Movimento aggiunto',
    );
  };

  if (deleting && transaction)
    return (
      <ConfirmDialog
        title="Eliminare il movimento?"
        description={
          linked
            ? 'È un trasferimento: si elimina anche il movimento sull’altro conto, tranne se viene da un estratto conto.'
            : transaction.imported
              ? 'Viene da un estratto conto: importando di nuovo lo stesso periodo tornerebbe. Per non contarlo puoi escluderlo dai totali.'
              : 'L’operazione non si può annullare.'
        }
        confirmLabel="Elimina"
        onConfirm={() =>
          act(
            () =>
              api('POST', '/transactions/bulk', {
                action: 'delete',
                ids: [transaction.id],
              }),
            'Movimento eliminato',
          )
        }
        onClose={onClose}
      />
    );

  return (
    <FormDialog
      title={transaction ? 'Modifica movimento' : 'Nuovo movimento'}
      onSubmit={save}
      onClose={onClose}
      disabled={!accountId}
      footer={
        transaction ? (
          <Button
            type="button"
            variant="destructive"
            className="sm:mr-auto"
            onClick={() => setDeleting(true)}
          >
            <Trash2 aria-hidden="true" />
            Elimina
          </Button>
        ) : null
      }
    >
      {accountOptions.length ? null : (
        <p role="alert">Prima crea un conto nella sezione Conti.</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoiceField
          label="Tipo"
          options={[
            { value: 'expense', label: 'Uscita' },
            { value: 'income', label: 'Entrata' },
          ]}
          value={direction}
          onChange={setDirection}
        />
        <TextField
          label="Importo (€)"
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          placeholder="0,00"
          required
          autoFocus={!transaction}
        />
        <div className="sm:col-span-2">
          <TextField
            label="Descrizione"
            value={description}
            onChange={setDescription}
            maxLength={500}
            required
          />
        </div>
        <TextField
          label="Data"
          type="date"
          value={date}
          onChange={setDate}
          required
        />
        <ChoiceField
          label="Conto"
          options={accountOptions}
          value={accountId}
          onChange={setAccountId}
        />
        <CategoryField value={categoryId} onChange={setChosenCategory} />
        <ChoiceField
          label="Pagato da"
          options={memberOptions}
          value={paidBy}
          onChange={setPaidBy}
        />
      </div>
      {canRemember ? (
        <div className="grid gap-2">
          <CheckField
            label="Usa sempre questa categoria per le descrizioni che contengono:"
            checked={remember}
            onChange={setRemember}
          />
          {remember ? (
            <TextField
              label="Testo da cercare"
              value={ruleText ?? description}
              onChange={setRuleText}
              maxLength={200}
              required
            />
          ) : null}
        </div>
      ) : null}
      <Field>
        <FieldLabel htmlFor={notesId}>Note</FieldLabel>
        <Textarea
          id={notesId}
          value={notes}
          maxLength={1000}
          onChange={(event) => setNotes(event.target.value)}
        />
      </Field>
      {linked ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-3">
          <span className="flex items-center gap-2">
            <ArrowLeftRight aria-hidden="true" className="size-4" />
            Trasferimento fra conti: non conta nei totali.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              void act(
                () => api('DELETE', `/transfers/${linked}`),
                'Movimenti scollegati',
              ).then((ok) => ok && onClose())
            }
          >
            <Unlink aria-hidden="true" />
            Scollega
          </Button>
        </div>
      ) : (
        <CheckField
          label="Escludi dai totali e dai budget"
          checked={excluded}
          onChange={setExcluded}
        />
      )}
      {transaction && !linked && accountOptions.length > 1 ? (
        <div className="flex items-end gap-2">
          <ChoiceField
            label={
              transaction.amount < 0
                ? 'È un trasferimento verso un altro conto'
                : 'È un trasferimento da un altro conto'
            }
            options={[
              { value: '', label: 'Scegli il conto…' },
              ...accountOptions.filter(
                (item) => item.value !== transaction.accountId,
              ),
            ]}
            value={counterpart}
            onChange={setCounterpart}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!counterpart}
            onClick={() =>
              void act(
                () =>
                  api('POST', '/transfers/from-transaction', {
                    transactionId: transaction.id,
                    accountId: counterpart,
                  }),
                'Trasferimento creato',
              ).then((ok) => ok && onClose())
            }
          >
            Crea
          </Button>
        </div>
      ) : null}
    </FormDialog>
  );
}
