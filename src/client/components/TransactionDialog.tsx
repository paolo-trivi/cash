import { useEffect, useId, useState } from 'react';
import { cn } from 'cn';
import { ArrowLeftRight, Trash2, Unlink } from 'lucide-react';
import { isIsoDate, localDate, shiftDays } from '@domain/dates';
import type {
  Account,
  ChildUse,
  Transaction,
  TransactionCreate,
  TransactionInput,
} from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import {
  findTwin,
  TWIN_DAYS,
  usualCategory,
  type Receipt,
} from '@domain/receipts';
import { matchRule } from '@domain/rules';
import { categoryLabel, reversalOf } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { ChildUseField, useChildOf } from '@/components/ChildUse';
import { EventField } from '@/components/EventField';
import { ReceiptScan } from '@/components/ReceiptScan';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import {
  AMOUNT_PROBLEM,
  amountProblem,
  descriptionProblem,
} from '@/lib/fields';
import { dateShort } from '@/lib/format';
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
  hint,
  checked,
  onChange,
}: {
  label: string;
  /** Una riga sotto: cosa succede a metterla. */
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal" className={cn(hint && 'items-start')}>
      <Checkbox
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        checked={checked}
        onCheckedChange={onChange}
      />
      {/* Anche le parole si toccano: la riga è alta almeno 44 px. */}
      <FieldLabel
        htmlFor={id}
        className={cn(
          'font-normal max-md:min-h-[2.75rem]',
          hint
            ? 'flex-col items-start gap-0.5'
            : 'max-md:-my-2 max-md:items-center',
        )}
      >
        <span id={`${id}-label`} className={cn(hint && 'font-medium')}>
          {label}
        </span>
        {hint ? (
          <span
            id={`${id}-hint`}
            className="text-sm text-muted-foreground md:text-xs"
          >
            {hint}
          </span>
        ) : null}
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
  if (!cents || cents < 0) throw new Error(AMOUNT_PROBLEM);
  return cents;
};

/** Cosa resta da controllare dopo aver letto uno scontrino. */
function ReceiptNotes({
  receipt,
  account,
  linked,
}: {
  receipt: Receipt;
  account: Account | undefined;
  /** Il conto scelto riceve da solo i movimenti della banca. */
  linked: boolean;
}) {
  const unread = [
    receipt.amount === null && 'l’importo',
    receipt.merchant === null && 'il negozio',
    receipt.date === null && 'la data: ho lasciato oggi',
  ].filter(Boolean);
  return (
    <div
      role="status"
      className="grid gap-1 rounded-lg bg-muted p-3 text-sm [&_p+p]:text-muted-foreground"
    >
      <p className="font-medium">
        {unread.length
          ? `Non ho letto bene ${unread.join(', ')}.`
          : 'Scontrino letto. Controlla e salva.'}
      </p>
      {receipt.vouchers ? (
        <p>
          Ho tolto <Amount cents={receipt.vouchers} /> pagati con buoni pasto.
        </p>
      ) : null}
      {receipt.payment === 'cash' && account?.kind !== 'cash' ? (
        <p>
          È pagato in contanti: scegli un conto di tipo Contanti. Se non c’è,
          crealo in Conti.
        </p>
      ) : receipt.payment !== 'cash' && linked ? (
        <p>
          Quando la spesa arriva dalla banca, Cash la unisce a questa: non conta
          due volte.
        </p>
      ) : null}
    </div>
  );
}

const remove = (id: string) =>
  api('POST', '/transactions/bulk', { action: 'delete', ids: [id] });

const nearby = (date: string) =>
  api<Transaction[]>(
    'GET',
    `/transactions?from=${shiftDays(date, -TWIN_DAYS)}&to=${shiftDays(date, TWIN_DAYS)}`,
  );

export function TransactionDialog({
  transaction,
  onClose,
}: {
  /** Assente per un movimento nuovo. */
  transaction?: Transaction;
  onClose: () => void;
}) {
  const { me, rules, accounts, act, canScan, automation, categories, loaded } =
    useStore();
  const memberOptions = useMemberOptions('Non indicato');
  const accountOptions = useAccountOptions(transaction?.accountId);
  const spendable = accounts.filter(
    (item) =>
      !item.archived && item.kind !== 'investment' && item.kind !== 'loan',
  );
  // Uno per finestra: riprovare dopo una risposta persa non crea un doppione.
  const [newId] = useState(() => crypto.randomUUID());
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
      spendable.find((item) => !item.child)?.id ??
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
  const [exceptional, setExceptional] = useState(
    Boolean(transaction?.exceptional),
  );
  // Vuoto vuol dire tutto l'importo.
  const [part, setPart] = useState(
    transaction?.exceptional &&
      transaction.exceptional < Math.abs(transaction.amount)
      ? plainEuro(transaction.exceptional)
      : '',
  );
  const [event, setEvent] = useState(transaction?.event ?? '');
  const [remember, setRemember] = useState(false);
  const [ruleText, setRuleText] = useState<string>();
  const [counterpart, setCounterpart] = useState('');
  const [deleting, setDeleting] = useState(false);
  const notesId = useId();
  const [receipt, setReceipt] = useState<Receipt>();
  const [near, setNear] = useState<{ date: string; rows: Transaction[] }>();
  const [answer, setAnswer] = useState<{ id: string; same: boolean }>();

  // Finché non si sceglie una categoria vale quella delle regole.
  const categoryId =
    chosenCategory ??
    matchRule(description, rules) ??
    (receipt ? usualCategory(description, loaded) : null) ??
    '';
  // Un'entrata in una categoria di spesa è un rimborso: meglio dirlo prima.
  const reversal = transaction?.transferId
    ? null
    : reversalOf(categories, {
        amount: direction === 'expense' ? -1 : 1,
        categoryId: categoryId || null,
      });

  // Uno scontrino può arrivare dopo il movimento della banca.
  const scanned = receipt !== undefined;
  useEffect(() => {
    if (!scanned || !isIsoDate(date)) return;
    let current = true;
    nearby(date).then(
      (rows) => current && setNear({ date, rows }),
      // Si riprova al salvataggio.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [scanned, date]);
  const twinAmong = (rows: Transaction[]) =>
    receipt && direction === 'expense'
      ? findTwin(
          { amount: parseEuro(amount) ?? 0, date, merchant: description },
          rows,
        )
      : undefined;
  const twin = near?.date === date ? twinAmong(near.rows) : undefined;
  const same = twin
    ? answer?.id === twin.item.id
      ? answer.same
      : twin.sure || undefined
    : false;

  const fill = (read: Receipt) => {
    setReceipt(read);
    setDirection('expense');
    setAmount(read.amount === null ? '' : plainEuro(read.amount));
    setDescription(read.merchant ?? '');
    setDate(read.date ?? localDate());
    // Dai contanti si paga in contanti, da tutti gli altri conti no.
    const fits = spendable.filter(
      (item) => (item.kind === 'cash') === (read.payment === 'cash'),
    );
    if (read.payment && !fits.some((item) => item.id === accountId))
      setAccountId(
        (current) =>
          (
            fits.find((item) => item.ownerId === me.id) ??
            fits.find((item) => item.ownerId === null) ??
            fits.find((item) => !item.child) ??
            fits[0]
          )?.id ?? current,
      );
  };
  const linked = transaction?.transferId ?? null;
  // Importo e conto li decide la banca: cambiarli sposterebbe il saldo.
  const synced = transaction?.synced ?? false;
  const canRemember =
    !linked && categoryId && matchRule(description, rules) !== categoryId;

  // Si spiega sul lato del figlio: una spesa dal suo conto, o un passaggio con
  // i grandi. Una spesa è per lui, se non si dice altro.
  const child = useChildOf(accountId);
  const otherChild = useChildOf(transaction?.transferAccountId ?? '');
  // Un movimento nuovo su un mutuo o un investimento nasce fuori dai totali.
  const kind = accounts.find((item) => item.id === accountId)?.kind;
  const aside = !transaction && (kind === 'loan' || kind === 'investment');
  const asksUse =
    child && !same && (linked ? !otherChild : direction === 'expense');
  const [chosenUse, setChosenUse] = useState<ChildUse | ''>();
  const childUse =
    chosenUse ?? transaction?.childUse ?? (linked ? '' : ('own' as const));

  const save = async () => {
    const cents = requireCents(amount);
    let found = twin;
    if (receipt && near?.date !== date) {
      const rows = await nearby(date);
      setNear({ date, rows });
      found = twinAmong(rows);
      if (found)
        throw new Error('C’è già un movimento uguale: guarda se è questo.');
    }
    if (found && same === undefined)
      throw new Error('Dimmi se è la stessa spesa o un’altra.');
    if (found && same) {
      const { item } = found;
      await api('PUT', `/transactions/${item.id}`, {
        date: item.date,
        // Il nome della banca è spesso illeggibile; quello di un familiare no.
        description: item.imported ? description : item.description,
        amount: item.amount,
        accountId: item.accountId,
        categoryId: categoryId || item.categoryId,
        paidBy: item.paidBy ?? (paidBy || null),
        notes: [notes, item.notes].filter(Boolean).join('. ').slice(0, 1000),
        excluded: item.excluded,
      } satisfies TransactionInput);
      await act(async () => {}, 'Movimento completato');
      return;
    }
    const input: TransactionInput = {
      date,
      description,
      amount: direction === 'expense' ? -cents : cents,
      accountId,
      categoryId: categoryId || null,
      paidBy: paidBy || null,
      notes,
      excluded,
      // Chi non ha mai deciso resta da decidere.
      ...(exceptional && !aside
        ? { exceptional: part.trim() ? requireCents(part) : cents, event }
        : transaction?.exceptional
          ? { exceptional: 0, event: null }
          : {}),
      ...(asksUse && chosenUse !== undefined
        ? { childUse: chosenUse || null }
        : {}),
    };
    if (transaction) await api('PUT', `/transactions/${transaction.id}`, input);
    else
      await api('POST', '/transactions', {
        ...input,
        id: newId,
      } satisfies TransactionCreate);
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
      transaction
        ? undefined
        : { action: () => remove(newId), done: 'Movimento eliminato' },
    );
  };

  return (
    <FormDialog
      title={transaction ? 'Modifica movimento' : 'Nuovo movimento'}
      onSubmit={save}
      onClose={onClose}
      submitLabel={same ? 'Completa' : 'Salva'}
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
      {!transaction && canScan && accountOptions.length ? (
        <ReceiptScan onRead={fill} />
      ) : null}
      {receipt && (!twin || receipt.date === null) ? (
        <ReceiptNotes
          receipt={receipt}
          account={accounts.find((item) => item.id === accountId)}
          linked={automation.bankAccounts.some(
            (item) => item.accountId === accountId,
          )}
        />
      ) : null}
      {twin ? (
        <div className="grid gap-3 rounded-lg border p-3">
          <div role="status" className="grid gap-1">
            <p className="text-sm font-medium">In Cash c’è già questa spesa?</p>
            <p className="flex min-w-0 justify-between gap-3">
              <span className="min-w-0 truncate">{twin.item.description}</span>
              <span className="shrink-0 font-semibold tabular-nums">
                <Amount cents={twin.item.amount} />
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              {dateShort(twin.item.date, localDate())} ·{' '}
              {accounts.find((item) => item.id === twin.item.accountId)?.name}
            </p>
          </div>
          <Segmented
            label="È la stessa spesa?"
            hideLabel
            options={[
              { value: 'same', label: 'Sì, è questa' },
              { value: 'other', label: 'No, è un’altra' },
            ]}
            value={same === undefined ? '' : same ? 'same' : 'other'}
            onChange={(value) =>
              setAnswer({ id: twin.item.id, same: value === 'same' })
            }
          />
          {same ? (
            <p className="text-xs text-muted-foreground">
              Cash aggiunge nome e categoria a quel movimento, senza crearne un
              altro.
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-4">
        {synced ? (
          <div className="col-span-2 rounded-lg bg-muted p-3">
            <p className="text-xl font-semibold tabular-nums">
              <Amount cents={transaction!.amount} plus />
            </p>
            <p className="text-xs text-muted-foreground">
              {accounts.find((item) => item.id === accountId)?.name} · dalla
              banca: importo e conto non si cambiano. Se non deve contare, metti
              la spunta «Non contare nei totali», qui sotto.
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
            problem={synced ? undefined : amountProblem(amount)}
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
            problem={descriptionProblem(description)}
            maxLength={500}
            required
          />
        </div>
        <div className="grid min-w-0 content-start gap-2 max-md:col-span-2 md:order-last">
          <CategoryField value={categoryId} onChange={setChosenCategory} />
          {reversal ? (
            <p className="text-xs text-muted-foreground">
              {reversal === 'Rimborso'
                ? `È un rimborso: riduce la spesa di «${categoryLabel(categories, categoryId)}» invece di contare fra le entrate.`
                : `È uno storno, cioè un’entrata restituita: riduce le entrate di «${categoryLabel(categories, categoryId)}» invece di contare fra le uscite.`}
            </p>
          ) : null}
          {transaction || categoryId ? null : (
            <FrequentCategories
              direction={direction}
              onChoose={setChosenCategory}
            />
          )}
        </div>
        {same ? null : (
          <TextField
            label="Data"
            type="date"
            value={date}
            onChange={setDate}
            required
          />
        )}
        {synced || same ? null : (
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
      {asksUse ? (
        <ChildUseField
          child={child}
          direction={direction === 'income' ? 'in' : 'out'}
          expense={!linked}
          value={childUse}
          onChange={setChosenUse}
        />
      ) : null}
      {linked || excluded || same || aside ? null : (
        <div
          className={cn(
            'grid gap-4',
            exceptional && 'rounded-xl border bg-muted/40 p-3',
          )}
        >
          <CheckField
            label={
              direction === 'income'
                ? 'Entrata fuori dal solito'
                : 'Spesa fuori dal solito'
            }
            hint="Resta nel saldo, ma non pesa su totali, medie e budget. La ritrovi a parte, fra le eccezionali."
            checked={exceptional}
            onChange={setExceptional}
          />
          {exceptional ? (
            <>
              <TextField
                label="Solo una parte (€, facoltativo)"
                description="Il resto conta come sempre."
                value={part}
                onChange={setPart}
                inputMode="decimal"
                placeholder={amount || '0,00'}
              />
              <EventField value={event} onChange={setEvent} />
            </>
          ) : null}
        </div>
      )}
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
                'Non sono più un trasferimento',
              ).then((ok) => ok && onClose())
            }
          >
            <Unlink aria-hidden="true" />
            Scollega
          </Button>
        </div>
      ) : aside ? (
        <p className="rounded-lg bg-muted p-3 text-sm">
          Su un mutuo o un investimento cambia solo il saldo: non conta fra
          entrate e uscite. Se i soldi arrivano da un altro conto, registra un
          trasferimento.
        </p>
      ) : (
        <CheckField
          label="Non contare nei totali"
          hint="Resta nel saldo e nell’elenco, ma non conta in nessun totale né nei budget. Per esempio i soldi anticipati per un amico."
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
      {deleting && transaction ? (
        <ConfirmDialog
          title="Eliminare il movimento?"
          description={
            linked
              ? 'È un trasferimento: si elimina anche il movimento sull’altro conto, tranne se viene da un estratto conto.'
              : transaction.imported
                ? 'Viene da un estratto conto: importando di nuovo lo stesso periodo tornerebbe. Se vuoi solo non contarlo, metti la spunta «Non contare nei totali».'
                : 'Una volta eliminato non si può recuperare.'
          }
          confirmLabel="Elimina"
          onConfirm={async () => {
            if (await act(() => remove(transaction.id), 'Movimento eliminato'))
              onClose();
          }}
          // Ripensandoci si torna al modulo, con ciò che si era scritto.
          onClose={() => setDeleting(false)}
        />
      ) : null}
    </FormDialog>
  );
}
