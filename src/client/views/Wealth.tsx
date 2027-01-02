import { useEffect, useState } from 'react';
import {
  ChartLine,
  ChevronDown,
  House,
  Plus,
  Trash2,
  TrendingUp,
  WalletCards,
} from 'lucide-react';
import { localDate, shiftDays } from '@domain/dates';
import type {
  Account,
  InvestmentInput,
  PastValuesInput,
  Wealth,
} from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import { inScope } from '@domain/owners';
import {
  investmentResult,
  parsePastValues,
  valueHistory,
  wealthHistory,
  type InvestmentResult,
} from '@domain/wealth';
import { Amount } from '@/components/Amount';
import { TrendLine } from '@/components/charts';
import { ChildLoanCard } from '@/components/ChildUse';
import { ChildrenCard, PersonPicker } from '@/components/PersonView';
import {
  EmptyState,
  FormDialog,
  PageHeader,
  RoomyStats,
  Segmented,
  TextField,
} from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { dateIt } from '@/lib/format';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

const RANGES = [
  { value: '90', label: '3 mesi' },
  { value: '365', label: '1 anno' },
  { value: '', label: 'Tutto' },
];

const percent = new Intl.NumberFormat('it-IT', {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
});
const plainNumber = new Intl.NumberFormat('it-IT', {
  maximumFractionDigits: 6,
  useGrouping: false,
});

const isQuoted = (account: Account) =>
  account.isin !== null && account.nominal !== null;

/** Gli acquisti e il nome nei movimenti: da qui guadagno e cedole. */
function PurchasesDialog({
  account,
  wealth,
  onSaved,
  onClose,
}: {
  account: Account;
  wealth: Wealth;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const quoted = isQuoted(account);
  const empty = { date: '', nominal: '', amount: '' };
  const [rows, setRows] = useState(() => {
    const saved = wealth.purchases
      .filter((item) => item.accountId === account.id)
      .map((item) => ({
        date: item.date ?? '',
        nominal: item.nominal ? plainEuro(item.nominal) : '',
        amount: plainEuro(item.amount),
      }));
    return saved.length ? saved : [empty];
  });
  const [incomeMatch, setIncomeMatch] = useState(account.incomeMatch ?? '');
  const change = (index: number, value: Partial<typeof empty>) =>
    setRows(
      rows.map((row, other) => (other === index ? { ...row, ...value } : row)),
    );
  return (
    <FormDialog
      title={`Acquisti di ${account.name}`}
      description="Servono per calcolare guadagno, perdita e cedole. La data si può lasciare vuota se non la ricordi."
      onSubmit={async () => {
        const purchases = rows
          .filter((row) => row.date || row.nominal || row.amount)
          .map((row) => {
            const amount = parseEuro(row.amount);
            const nominal = row.nominal ? parseEuro(row.nominal) : null;
            if (!amount || amount < 0)
              throw new Error('Scrivi quanto hai pagato, per esempio 980,50.');
            if (nominal === undefined || (nominal !== null && nominal <= 0))
              throw new Error(
                'Scrivi il valore nominale, per esempio 1.000,00.',
              );
            return { date: row.date || null, nominal, amount };
          });
        await api('PUT', `/accounts/${account.id}/investment`, {
          purchases,
          incomeMatch: incomeMatch.trim() || null,
        } satisfies InvestmentInput);
        await onSaved();
      }}
      onClose={onClose}
    >
      <ol className="grid gap-4">
        {rows.map((row, index) => (
          <li key={index} className="grid gap-3 border-b pb-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Acquisto {index + 1}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Togli l’acquisto ${index + 1}`}
                onClick={() =>
                  setRows(rows.filter((_, other) => other !== index))
                }
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextField
                label="Data"
                type="date"
                value={row.date}
                onChange={(date) => change(index, { date })}
              />
              {quoted ? (
                <TextField
                  label="Valore nominale (€)"
                  value={row.nominal}
                  onChange={(nominal) => change(index, { nominal })}
                  inputMode="decimal"
                />
              ) : null}
              <TextField
                label="Pagato (€)"
                value={row.amount}
                onChange={(amount) => change(index, { amount })}
                inputMode="decimal"
              />
            </div>
          </li>
        ))}
      </ol>
      <Button
        type="button"
        variant="outline"
        onClick={() => setRows([...rows, empty])}
      >
        <Plus aria-hidden="true" />
        Aggiungi un acquisto
      </Button>
      <p className="text-xs text-muted-foreground">
        I trasferimenti verso questo conto si sommano da soli: non riscriverli
        qui.
      </p>
      <TextField
        label="Nome nei movimenti (facoltativo)"
        description="Come la banca chiama il titolo quando accredita cedole o dividendi. Serve se hai più di un investimento."
        value={incomeMatch}
        onChange={setIncomeMatch}
        maxLength={80}
      />
    </FormDialog>
  );
}

/** Un elenco di date e valori, da scrivere o incollare. */
function PastValuesDialog({
  account,
  wealth,
  onSaved,
  onClose,
}: {
  account: Account;
  wealth: Wealth;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}) {
  const quoted = isQuoted(account);
  const [text, setText] = useState(() =>
    valueHistory(account, wealth, localDate())
      .filter((item) => item.source === 'past')
      .map(
        (item) =>
          `${item.date.split('-').reverse().join('/')} ${
            item.price === null
              ? plainEuro(item.value)
              : plainNumber.format(item.price)
          }`,
      )
      .join('\n'),
  );
  return (
    <FormDialog
      title="Valori passati"
      description={
        quoted
          ? 'Una riga per giorno, con la data e il prezzo del titolo. Puoi incollare due colonne da un foglio di calcolo.'
          : 'Una riga per giorno, con la data e il valore in euro. Puoi incollare due colonne da un foglio di calcolo.'
      }
      onSubmit={async () => {
        const rows = parsePastValues(text, localDate());
        await api('PUT', `/accounts/${account.id}/past-values`, {
          rows,
        } satisfies PastValuesInput);
        await onSaved();
      }}
      onClose={onClose}
    >
      <Field>
        <FieldLabel htmlFor="valori-passati">Data e valore</FieldLabel>
        <Textarea
          id="valori-passati"
          className="max-h-80 min-h-40 font-mono"
          value={text}
          placeholder={
            quoted
              ? '30/06/2026 98,40\n31/12/2026 97,15'
              : '30/06/2026 5200,00\n31/12/2026 5350,00'
          }
          onChange={(event) => setText(event.target.value)}
        />
        <FieldDescription>
          Nel grafico restano tratteggiati, distinti da quelli letti da Cash.
        </FieldDescription>
      </Field>
    </FormDialog>
  );
}

function Row({
  label,
  cents,
  hint,
  plus,
  strong,
}: {
  label: string;
  cents: number;
  hint?: string | undefined;
  plus?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <dt className={strong ? 'font-medium' : 'text-muted-foreground'}>
        {label}
      </dt>
      <dd className="ml-auto flex flex-wrap justify-end gap-x-2 text-right font-medium tabular-nums">
        <span>
          <Amount cents={cents} plus={plus ?? false} />
        </span>
        {hint ? <span className="text-muted-foreground">{hint}</span> : null}
      </dd>
    </div>
  );
}

function Result({
  account,
  result,
}: {
  account: Account;
  result: InvestmentResult;
}) {
  const { paid, gain, received, estimated, coupons } = result;
  const share = (cents: number) =>
    paid ? percent.format(cents / paid) : undefined;
  const income = received + estimated;
  return (
    <>
      <dl className="grid gap-2">
        {paid === null ? null : <Row label="Pagato" cents={paid} />}
        <Row label="Valore di oggi" cents={account.balance} />
        {gain === null ? null : (
          <Row
            label={gain < 0 ? 'Perdita' : 'Guadagno'}
            cents={gain}
            hint={share(gain)}
            plus
            strong
          />
        )}
        {income ? (
          <Row label="Cedole e dividendi netti" cents={income} plus />
        ) : null}
        {gain !== null && income ? (
          <Row
            label={
              gain + income < 0 ? 'Perdita con cedole' : 'Guadagno con cedole'
            }
            cents={gain + income}
            hint={share(gain + income)}
            plus
            strong
          />
        ) : null}
      </dl>
      {coupons.length ? (
        <details className="group -my-2 border-y">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring active:opacity-70 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1 font-medium">
              Cedole e dividendi
            </span>
            <span className="text-muted-foreground">{coupons.length}</span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          <ul className="grid gap-2 pb-3">
            {coupons.map((item) => (
              <li
                key={`${item.date}:${item.estimated}:${item.amount}`}
                className="flex justify-between gap-3"
              >
                <span>
                  {dateIt(item.date)}
                  {item.estimated ? (
                    <span className="text-muted-foreground"> · stimata</span>
                  ) : null}
                </span>
                <span className="tabular-nums">
                  <Amount cents={item.amount} plus />
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="grid gap-1 text-xs text-muted-foreground">
        {received && estimated ? (
          <p>
            Le cedole ricevute sono già tra le entrate del conto;{' '}
            <Amount cents={estimated} /> sono una stima, tasse già tolte, per il
            tempo prima dei tuoi movimenti.
          </p>
        ) : received ? (
          <p>Le cedole ricevute sono già tra le entrate del conto.</p>
        ) : estimated ? (
          <p>
            Le cedole sono una stima, tasse già tolte, per il tempo prima dei
            tuoi movimenti.
          </p>
        ) : null}
        {gain === null ? (
          <p>Per vedere guadagno o perdita, scrivi quanto hai pagato.</p>
        ) : result.incomplete ? (
          <p>
            Le cedole possono essere incomplete: mancano quelle incassate prima
            dei movimenti in Cash o degli acquisti senza data.
          </p>
        ) : null}
        {result.missingNominal ? (
          <p>
            Negli acquisti che hai scritto mancano titoli per{' '}
            <Amount cents={result.missingNominal} /> di valore nominale.
          </p>
        ) : null}
      </div>
    </>
  );
}

const SOURCE_NOTES = {
  quote: 'Letto dalla Borsa',
  manual: 'Scritto a mano',
  past: 'Ricostruito',
};

function InvestmentCard({
  account,
  wealth,
  from,
  today,
  onSaved,
}: {
  account: Account;
  wealth: Wealth;
  from: string;
  today: string;
  onSaved: () => Promise<unknown>;
}) {
  const { accounts } = useStore();
  const [dialog, setDialog] = useState<'purchases' | 'past'>();
  const result = investmentResult(account, accounts, wealth, today);
  const points = valueHistory(account, wealth, today, from);
  const solidFrom =
    points.find((item) => item.source !== 'past')?.date ?? today;
  const dialogProps = {
    account,
    wealth,
    onSaved,
    onClose: () => setDialog(undefined),
  };
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{account.name}</CardTitle>
        <CardDescription>
          {points.length > 1
            ? `${points.length - 1} ${points.length === 2 ? 'valore salvato' : 'valori salvati'} dal ${dateIt(points[0]!.date)}`
            : 'Lo storico inizia dalla prossima lettura'}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-4">
        {points.length > 1 ? (
          <TrendLine
            label={`Valore di ${account.name} nel tempo`}
            solidFrom={solidFrom}
            reference={
              result.paid === null
                ? undefined
                : { label: 'Pagato', value: result.paid }
            }
            points={points.map((item) => ({
              date: item.date,
              value: item.value,
              note: [
                item.source ? SOURCE_NOTES[item.source] : 'Valore di oggi',
                ...(item.price
                  ? [`prezzo ${plainNumber.format(item.price)}`]
                  : []),
              ].join(', '),
            }))}
          />
        ) : null}
        <Result account={account} result={result} />
        {/* Tre azioni uguali: sul telefono si dividono la riga. */}
        <div className="flex flex-wrap gap-2 max-md:*:flex-1 max-md:*:px-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDialog('purchases')}
          >
            Acquisti
          </Button>
          <Button variant="outline" size="sm" onClick={() => setDialog('past')}>
            Valori passati
          </Button>
          {account.count ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate(`/movimenti?conto=${account.id}`)}
            >
              Movimenti
            </Button>
          ) : null}
        </div>
      </CardContent>
      {dialog === 'purchases' ? <PurchasesDialog {...dialogProps} /> : null}
      {dialog === 'past' ? <PastValuesDialog {...dialogProps} /> : null}
    </Card>
  );
}

/** In mezza riga di un telefono stretto un mutuo andrebbe a capo prima di «€». */
const Half = ({ cents }: { cents: number }) => (
  <span className="max-[389px]:text-lg">
    <Amount cents={cents} />
  </span>
);

export function WealthView() {
  const { accounts, scope, reload } = useStore();
  const [wealth, setWealth] = useState<Wealth>();
  const [error, setError] = useState('');
  const [range, setRange] = useState('365');
  // I saldi arrivano dallo store: quando si rileggono, si rilegge la storia.
  useEffect(() => {
    let current = true;
    api<Wealth>('GET', '/wealth').then(
      (next) => {
        if (!current) return;
        setWealth(next);
        setError('');
      },
      (cause: Error) => current && setError(cause.message),
    );
    return () => {
      current = false;
    };
  }, [accounts]);

  const own = inScope(accounts, scope);
  if (!own.length)
    return (
      <>
        <PageHeader title="Patrimonio" />
        <EmptyState
          icon={ChartLine}
          title="Nessun conto"
          description="Crea i conti per vedere come cambia il patrimonio nel tempo."
        >
          <Button onClick={() => navigate('/conti')}>Crea un conto</Button>
        </EmptyState>
      </>
    );
  if (!wealth)
    return (
      <>
        <PageHeader title="Patrimonio" />
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : (
          <Spinner />
        )}
      </>
    );

  const today = localDate();
  const from = range ? shiftDays(today, -Number(range)) : '';
  const history = wealthHistory(own, wealth, today, from);
  const now = history.points.at(-1)!;
  const then = history.points[0]!;
  const change = (key: 'net' | 'available' | 'investments' | 'debts') =>
    history.points.length > 1 ? (
      <>
        <Amount cents={now[key] - then[key]} plus /> dal {dateIt(then.date)}
      </>
    ) : null;
  const investments = own.filter((item) => item.kind === 'investment');
  const names = new Map(own.map((item) => [item.id, item.name]));
  return (
    <>
      <PageHeader title="Patrimonio">
        <PersonPicker />
        <div className="max-md:w-full md:w-60">
          <Segmented
            label="Periodo"
            hideLabel
            options={RANGES}
            value={range}
            onChange={setRange}
          />
        </div>
      </PageHeader>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <RoomyStats>
        <StatGroup label="Patrimonio">
          <StatCard
            wide
            hero
            title="Patrimonio"
            icon={ChartLine}
            value={<Amount cents={now.net} living />}
          >
            {change('net')}
          </StatCard>
          <StatCard
            wide
            title="Saldo di oggi"
            icon={WalletCards}
            value={<Amount cents={now.available} />}
          >
            {change('available')}
          </StatCard>
          <StatCard
            title="Investimenti"
            icon={TrendingUp}
            value={<Half cents={now.investments} />}
          >
            {change('investments')}
          </StatCard>
          <StatCard
            title="Mutui e prestiti"
            icon={House}
            value={<Half cents={now.debts} />}
          >
            {change('debts')}
          </StatCard>
        </StatGroup>
      </RoomyStats>
      <ChildrenCard />
      <ChildLoanCard />
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Patrimonio nel tempo</CardTitle>
          <CardDescription>
            Il saldo con gli investimenti, meno i debiti
            {history.points.length > 1
              ? `, dal ${dateIt(then.date)} a oggi`
              : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3">
          {history.points.length > 1 ? (
            <TrendLine
              label="Patrimonio nel tempo"
              solidFrom={history.knownFrom}
              points={history.points.map((item) => ({
                date: item.date,
                value: item.net,
                details: [
                  ['Saldo', item.available],
                  ['Investimenti', item.investments],
                  ['Debiti', item.debts],
                ],
              }))}
            />
          ) : (
            <p className="text-muted-foreground">
              La linea comincia domani: Cash ricorda il valore di ogni giorno e
              qui vedrai come cambia.
            </p>
          )}
          {history.partial.length ? (
            <p className="text-xs text-muted-foreground">
              Il tratto tratteggiato è una stima: Cash conosce{' '}
              {history.partial
                .map(
                  (item) =>
                    `${names.get(item.id)} solo dal ${dateIt(item.from)}`,
                )
                .join(', ')}
              .
            </p>
          ) : null}
        </CardContent>
      </Card>
      {investments.length ? (
        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
          {investments.map((account) => (
            <InvestmentCard
              key={account.id}
              account={account}
              wealth={wealth}
              from={from}
              today={today}
              onSaved={reload}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}
