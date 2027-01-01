import { useId, useState } from 'react';
import { cn } from 'cn';
import { ArrowLeftRight, Trash2, Unlink } from 'lucide-react';
import { localDate } from '@domain/dates';
import type { Transaction, TransactionInput } from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import { matchRule } from '@domain/rules';
import { Amount } from '@/components/Amount';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { CategoryIcon, CategoryTag } from '@/lib/icons';
import { useStore } from '@/lib/store';
import {
  CategoryField,
  ChoiceField,
  ConfirmDialog,
  FormDialog,
  Segmented,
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

type Direction = 'expense' | 'income';

export function DirectionField({
  value,
  onChange,
}: {
  value: Direction;
  onChange: (value: Direction) => void;
}) {
  return (
    <Segmented
      label="Tipo"
      options={[
        { value: 'expense', label: 'Uscita' },
        { value: 'income', label: 'Entrata' },
      ]}
      value={value}
      onChange={onChange}
    />
  );
}

/** Sul telefono l'importo è la prima cosa che si scrive e si controlla. */
export const BIG_AMOUNT =
  'tabular-nums max-md:h-16 max-md:rounded-xl max-md:text-center max-md:text-3xl max-md:font-semibold';

/** Sul telefono le categorie più usate si scelgono con un tocco. */
function FrequentCategories({
  direction,
  onChoose,
}: {
  direction: Direction;
  onChoose: (id: string) => void;
}) {
  const { categories, counted } = useStore();
  const uses = new Map<string, number>();
  for (const { amount, categoryId } of counted)
    if (categoryId && amount > 0 === (direction === 'income'))
      uses.set(categoryId, (uses.get(categoryId) ?? 0) + 1);
  const top = [...uses]
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6)
    .flatMap(([id]) => categories.find((item) => item.id === id) ?? []);
  if (!top.length) return null;
  return (
    <div
      role="group"
      aria-label="Categorie più usate"
      className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:hidden"
    >
      {top.map((category) => (
        <button
          key={category.id}
          type="button"
          className="shrink-0 rounded-full py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-70"
          onClick={() => onChoose(category.id)}
        >
          <CategoryTag
            categories={categories}
            id={category.id}
            className="h-9 px-3 text-sm"
          >
            <CategoryIcon categories={categories} id={category.id} />
            {category.name}
          </CategoryTag>
        </button>
      ))}
    </div>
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
  const spendable = accounts.filter(
    (item) =>
      !item.archived && item.kind !== 'investment' && item.kind !== 'loan',
  );
  const [direction, setDirection] = useState<Direction>(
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
      // Il proprio conto, altrimenti quello della famiglia; mai un mutuo o un
      // investimento, da cui non si paga la spesa.
      spendable.find((item) => item.ownerId === me.id)?.id ??
      spendable[0]?.id ??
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
  // Importo e conto li decide la banca: cambiarli sposterebbe il saldo.
  const synced = transaction?.synced ?? false;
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
        transaction && !synced ? (
          <Button
            type="button"
            variant="destructive"
            className="md:mr-auto"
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
      <div className="grid grid-cols-2 gap-4">
        {synced ? (
          <div className="col-span-2 rounded-lg bg-muted p-3">
            <p className="text-xl font-semibold tabular-nums">
              <Amount cents={transaction!.amount} plus />
            </p>
            <p className="text-xs text-muted-foreground">
              {accounts.find((item) => item.id === accountId)?.name} · dalla
              banca: importo e conto non si cambiano. Se non deve contare,
              escludilo dai totali.
            </p>
          </div>
        ) : null}
        <div className={cn('max-md:col-span-2', synced && 'hidden')}>
          <DirectionField value={direction} onChange={setDirection} />
        </div>
        <div className={cn('max-md:col-span-2', synced && 'hidden')}>
          <TextField
            label="Importo (€)"
            value={amount}
            onChange={setAmount}
            inputMode="decimal"
            placeholder="0,00"
            required
            autoFocus={!transaction}
            className={BIG_AMOUNT}
          />
        </div>
        <div className="col-span-2">
          <TextField
            label="Descrizione"
            value={description}
            onChange={setDescription}
            maxLength={500}
            required
          />
        </div>
        <div className="grid min-w-0 content-start gap-2 max-md:col-span-2 md:order-last">
          <CategoryField value={categoryId} onChange={setChosenCategory} />
          {transaction || categoryId ? null : (
            <FrequentCategories
              direction={direction}
              onChoose={setChosenCategory}
            />
          )}
        </div>
        <TextField
          label="Data"
          type="date"
          value={date}
          onChange={setDate}
          required
        />
        {synced ? null : (
          <ChoiceField
            label="Conto"
            options={accountOptions}
            value={accountId}
            onChange={setAccountId}
          />
        )}
        <div className="max-md:col-span-2 md:order-last">
          <ChoiceField
            label="Pagato da"
            options={memberOptions}
            value={paidBy}
            onChange={setPaidBy}
          />
        </div>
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
