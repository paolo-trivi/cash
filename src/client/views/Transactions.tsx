import {
  Fragment,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { cn } from 'cn';
import {
  ArrowLeftRight,
  Download,
  Link2,
  ListChecks,
  ReceiptText,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { localDate } from '@domain/dates';
import { exportCsv } from '@domain/csv';
import type { BulkInput, Transaction } from '@domain/model';
import { inScope, scopes, SHARED } from '@domain/owners';
import { parsePeriod } from '@domain/periods';
import {
  countedTransactions,
  EMPTY_FILTER,
  exceptionalTransactions,
  filterTransactions,
  totals,
  UNCATEGORIZED,
  type TransactionFilter,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { BottomSheet } from '@/components/BottomSheet';
import { CategorySelect } from '@/components/CategorySelect';
import { ExceptionalDialog } from '@/components/Exceptional';
import { ImportDialog } from '@/components/ImportDialog';
import {
  ConfirmDialog,
  EmptyState,
  PageHeader,
  useCategoryOptions,
  useMemberOptions,
  YearPicker,
} from '@/components/shared';
import { PendingPayments } from '@/components/PendingPayments';
import { TransactionDialog } from '@/components/TransactionDialog';
import { TransactionRow } from '@/components/TransactionRow';
import { TransferDialog } from '@/components/TransferDialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import { SelectField } from '@/components/ui/selection-field';
import { useIsMobile } from '@/hooks/use-mobile';
import { api } from '@/lib/api';
import { dayIt, monthIt, movements, periodIt } from '@/lib/format';
import { useStore } from '@/lib/store';

const PAGE = 100;
type Dialog =
  | { kind: 'edit'; transaction: Transaction }
  | { kind: 'transfer' | 'import' | 'delete' | 'exceptional' };

function initialFilter(): TransactionFilter {
  const query = new URLSearchParams(location.search);
  const period = query.get('periodo') ?? query.get('mese') ?? '';
  return {
    ...EMPTY_FILTER,
    period: parsePeriod(period) ? period : '',
    categoryId: query.get('categoria') ?? '',
    accountId: query.get('conto') ?? '',
    memberId: query.get('persona') ?? '',
    direction:
      query.get('tipo') === 'eccezionali'
        ? 'exceptional'
        : query.get('tipo') === 'da-confermare'
          ? 'hint'
          : '',
  };
}

function download(name: string, content: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export function Transactions() {
  const store = useStore();
  const { accounts, act, categories, loaded, members, setPeriod, year } = store;
  const [filter, setFilter] = useState(initialFilter);
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>();
  const isMobile = useIsMobile();
  const [filtering, setFiltering] = useState(false);
  // Sul telefono le caselle compaiono solo quando servono.
  const [selecting, setSelecting] = useState(false);
  const memberOptions = useMemberOptions('Tutte le persone');
  const paidByOptions = useMemberOptions('Nessuno');
  const categoryOptions = useCategoryOptions();

  // Un indirizzo aperto da capo può chiedere un periodo non ancora letto.
  const [asked] = useState(filter.period);
  useEffect(() => {
    if (asked) setPeriod(asked);
  }, [asked, setPeriod]);

  const deferred = useDeferredValue(filter);
  const transactions = deferred.period ? loaded : store.transactions;
  const rows = useMemo(
    () => filterTransactions(transactions, categories, accounts, deferred),
    [transactions, categories, accounts, deferred],
  );
  const onlyExceptional = deferred.direction === 'exceptional';
  const { sum, apart } = useMemo(() => {
    const exceptional = exceptionalTransactions(rows, categories);
    return onlyExceptional
      ? { sum: totals(exceptional, categories), apart: 0 }
      : {
          sum: totals(countedTransactions(rows, categories), categories),
          apart: totals(exceptional, categories).net,
        };
  }, [rows, categories, onlyExceptional]);
  const set = (change: Partial<TransactionFilter>) => {
    setFilter((current) => ({ ...current, ...change }));
    setLimit(PAGE);
    setSelected(new Set());
  };
  const active = Object.values(filter).some(Boolean);

  // I pagamenti in sospeso sono di questi giorni e non hanno una categoria.
  const thisMonth = localDate().slice(0, 7);
  const showPending =
    year === Number(thisMonth.slice(0, 4)) &&
    (!filter.period || filter.period === thisMonth) &&
    !filter.query &&
    !filter.direction &&
    !filter.categoryId &&
    !filter.memberId;
  // Solo ciò che si vede può essere selezionato e modificato insieme.
  const visible = rows.slice(0, limit);
  const chosen = visible.filter((item) => selected.has(item.id));
  const ids = chosen.map((item) => item.id);
  const stopSelecting = () => {
    setSelected(new Set());
    setSelecting(false);
  };
  const bulk = async (input: BulkInput, done: string) => {
    if (await act(() => api('POST', '/transactions/bulk', input), done))
      stopSelecting();
  };
  // Un giroconto proposto: una persona lo conferma o dice che non lo è.
  const [deciding, setDeciding] = useState(false);
  const decide = async (item: Transaction, path: string, done: string) => {
    setDeciding(true);
    await act(
      () => api('POST', path, { firstId: item.id, secondId: item.hintId }),
      done,
    );
    setDeciding(false);
  };
  const [first, second] = chosen;
  const linkable =
    chosen.length === 2 &&
    first!.amount === -second!.amount &&
    first!.accountId !== second!.accountId &&
    !first!.transferId &&
    !second!.transferId;

  const search = (
    <InputGroup>
      <InputGroupAddon>
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        enterKeyHint="search"
        aria-label="Cerca nei movimenti"
        placeholder={
          isMobile
            ? 'Cerca nei movimenti'
            : 'Cerca per descrizione, note, categoria o importo'
        }
        value={filter.query}
        onChange={(event) => set({ query: event.target.value })}
      />
    </InputGroup>
  );
  const months = Array.from({ length: 12 }, (_, index) => {
    const value = `${year}-${String(index + 1).padStart(2, '0')}`;
    return { value, label: monthIt(value) };
  });
  const choices = {
    period: [
      { value: '', label: 'Tutto l’anno' },
      // Il periodo arrivato dalla Panoramica può non essere un mese.
      ...(filter.period && !months.some((item) => item.value === filter.period)
        ? [{ value: filter.period, label: periodIt(filter.period) }]
        : []),
      ...months,
    ],
    direction: [
      { value: '', label: 'Tutti i tipi' },
      { value: 'expense', label: 'Uscite' },
      { value: 'income', label: 'Entrate' },
      { value: 'transfer', label: 'Trasferimenti' },
      { value: 'exceptional', label: 'Eccezionali' },
      { value: 'hint', label: 'Giroconti da confermare' },
    ],
    accountId: [
      {
        value: '',
        label: accounts.some((item) => item.child)
          ? 'Tutti, tranne i figli'
          : 'Tutti i conti',
      },
      ...scopes(accounts, members).map(({ value, label }) => ({
        value,
        label: value === SHARED ? 'Conti comuni' : `Conti di ${label}`,
      })),
      ...accounts.map((item) => ({ value: item.id, label: item.name })),
    ],
    categoryId: [
      { value: '', label: 'Tutte le categorie' },
      { value: UNCATEGORIZED, label: 'Senza categoria' },
      ...categoryOptions,
    ],
    memberId: memberOptions,
  };
  const select = (key: keyof typeof choices, label: string) => ({
    label,
    control: (
      <SelectField
        className="w-full"
        aria-label={label}
        options={choices[key]}
        value={filter[key]}
        onValueChange={(value) => set({ [key]: value })}
      />
    ),
  });
  const fields = [
    {
      label: 'Anno',
      control: (
        <YearPicker
          onPick={(value) =>
            set({
              // Lo stesso mese nell'anno scelto; un altro periodo non vale più.
              period:
                filter.period.length === 7
                  ? `${value}${filter.period.slice(4)}`
                  : '',
            })
          }
        />
      ),
    },
    select('period', 'Periodo'),
    select('direction', 'Tipo'),
    select('accountId', 'Conto'),
    {
      label: 'Categoria',
      control: (
        <CategorySelect
          aria-label="Categoria"
          options={choices.categoryId}
          value={filter.categoryId}
          onValueChange={(categoryId) => set({ categoryId })}
        />
      ),
    },
    select('memberId', 'Pagato da'),
  ];
  const chips = (Object.keys(choices) as (keyof typeof choices)[]).flatMap(
    (key) => {
      const value = filter[key];
      const label = choices[key].find((item) => item.value === value)?.label;
      return value ? [[key, label ?? value] as const] : [];
    },
  );
  const showBoxes = !isMobile || selecting;

  const days = new Map<string, Transaction[]>();
  for (const item of visible)
    days.set(item.date, [...(days.get(item.date) ?? []), item]);

  return (
    <>
      <PageHeader
        title="Movimenti"
        actions={[
          ...(isMobile && rows.length
            ? [
                {
                  label: 'Seleziona più movimenti',
                  icon: ListChecks,
                  onClick: () => setSelecting(true),
                },
              ]
            : []),
          {
            label: 'Trasferimento',
            icon: ArrowLeftRight,
            onClick: () => setDialog({ kind: 'transfer' }),
          },
          {
            label: 'Importa',
            icon: Upload,
            onClick: () => setDialog({ kind: 'import' }),
          },
          {
            label: 'Esporta CSV',
            icon: Download,
            // A metà lettura il file avrebbe solo una parte dei movimenti.
            disabled: !rows.length || store.loading,
            onClick: () =>
              download(
                `cash-${filter.period || year}.csv`,
                exportCsv(rows, { accounts, categories, members }),
              ),
          },
        ]}
      />
      {isMobile ? (
        <>
          <div className="flex gap-2">
            {search}
            <Button
              variant="outline"
              className="px-3"
              aria-label={
                chips.length ? `Filtri, ${chips.length} attivi` : 'Filtri'
              }
              onClick={() => setFiltering(true)}
            >
              <SlidersHorizontal aria-hidden="true" />
              {chips.length ? (
                <span className="grid size-5 place-items-center rounded-full bg-primary text-xs text-foreground dark:text-primary-foreground">
                  {chips.length}
                </span>
              ) : null}
            </Button>
          </div>
          {chips.length ? (
            <ul
              aria-label="Filtri attivi"
              className="no-scrollbar -mx-4 -my-1 flex gap-2 overflow-x-auto px-4"
            >
              {chips.map(([key, label]) => (
                <li key={key} className="shrink-0">
                  <Button
                    variant="secondary"
                    size="xs"
                    className="rounded-full"
                    aria-label={`Togli il filtro ${label}`}
                    onClick={() => set({ [key]: '' })}
                  >
                    {label}
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <div className="grid grid-cols-4 gap-2 lg:grid-cols-7">
          <div className="col-span-4 lg:col-span-7">{search}</div>
          {fields.map(({ label, control }) => (
            <Fragment key={label}>{control}</Fragment>
          ))}
          <Button
            variant="ghost"
            disabled={!active}
            onClick={() => set(EMPTY_FILTER)}
          >
            <X aria-hidden="true" />
            Azzera filtri
          </Button>
        </div>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground max-md:hidden">
        <span>{movements(rows.length)}</span>
        <span>
          Entrate <Amount cents={sum.income} />
        </span>
        <span>
          Uscite <Amount cents={sum.expense} />
        </span>
        <span>
          Differenza <Amount cents={sum.net} />
        </span>
        {apart ? (
          <span>
            Eccezionali, a parte <Amount cents={apart} plus />
          </span>
        ) : null}
      </p>
      <dl className="grid grid-cols-3 gap-2 md:hidden">
        {(
          [
            ['Entrate', sum.income],
            ['Uscite', sum.expense],
            ['Differenza', sum.net],
          ] as const
        ).map(([label, cents]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-[0.9375rem] font-semibold tracking-tight tabular-nums">
              <Amount cents={cents} />
            </dd>
          </div>
        ))}
        {apart ? (
          <div className="col-span-3 flex gap-1.5 text-xs text-muted-foreground">
            <dt>Eccezionali, a parte:</dt>
            <dd className="tabular-nums">
              <Amount cents={apart} plus />
            </dd>
          </div>
        ) : null}
      </dl>
      {chosen.length || (isMobile && selecting) ? (
        <div
          role="toolbar"
          aria-label="Azioni sui movimenti selezionati"
          className="z-20 flex items-center gap-2 border bg-popover p-2 shadow-md max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(var(--tab-bar)+0.5rem)] max-md:flex-wrap max-md:rounded-2xl md:sticky md:top-16 md:flex-wrap md:rounded-lg"
        >
          <span className="px-1 text-sm font-medium">
            {!chosen.length
              ? 'Tocca i movimenti da scegliere'
              : chosen.length === 1
                ? '1 selezionato'
                : `${chosen.length} selezionati`}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Annulla selezione"
            className="ml-auto md:order-last"
            onClick={stopSelecting}
          >
            <X aria-hidden="true" />
          </Button>
          {chosen.length ? (
            <div className="no-scrollbar flex items-center gap-2 max-md:-mx-2 max-md:w-[calc(100%+1rem)] max-md:overflow-x-auto max-md:px-2 max-md:pb-0.5 md:flex-wrap *:shrink-0">
              <div className="w-44">
                <CategorySelect
                  aria-label="Assegna categoria"
                  size="sm"
                  options={[
                    { value: '-', label: 'Categoria…' },
                    { value: '', label: 'Senza categoria' },
                    ...categoryOptions,
                  ]}
                  value="-"
                  onValueChange={(value) =>
                    value !== '-' &&
                    void bulk(
                      { action: 'category', ids, categoryId: value || null },
                      'Categoria assegnata',
                    )
                  }
                />
              </div>
              <SelectField
                aria-label="Assegna chi ha pagato"
                size="sm"
                options={[
                  { value: '-', label: 'Pagato da…' },
                  ...paidByOptions,
                ]}
                value="-"
                onValueChange={(value) =>
                  value !== '-' &&
                  void bulk(
                    { action: 'paidBy', ids, paidBy: value || null },
                    'Persona assegnata',
                  )
                }
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const excluded = !chosen.every((item) => item.excluded);
                  void bulk(
                    { action: 'excluded', ids, excluded },
                    excluded ? 'Esclusi dai totali' : 'Inclusi nei totali',
                  );
                }}
              >
                {chosen.every((item) => item.excluded)
                  ? 'Includi nei totali'
                  : 'Escludi dai totali'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={chosen.every((item) => item.transferId)}
                onClick={() =>
                  chosen.every((item) => item.exceptional)
                    ? void bulk(
                        {
                          action: 'exceptional',
                          ids,
                          exceptional: false,
                          event: null,
                        },
                        'Di nuovo nei conteggi',
                      )
                    : setDialog({ kind: 'exceptional' })
                }
              >
                {chosen.every((item) => item.exceptional)
                  ? 'Non eccezionali'
                  : 'Eccezionali…'}
              </Button>
              {linkable ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void act(
                      () =>
                        api('POST', '/transfers/link', {
                          firstId: first!.id,
                          secondId: second!.id,
                        }),
                      'Collegati come trasferimento',
                    ).then((ok) => ok && stopSelecting())
                  }
                >
                  <Link2 aria-hidden="true" />
                  Collega come trasferimento
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setDialog({ kind: 'delete' })}
              >
                <Trash2 aria-hidden="true" />
                Elimina
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {showPending ? (
        <PendingPayments accounts={inScope(accounts, filter.accountId)} />
      ) : null}
      {rows.length ? (
        // `clip` taglia gli angoli senza fermare le date che restano in alto.
        <Card
          className={cn(
            'gap-0 overflow-clip py-0',
            showBoxes && isMobile && 'mb-28',
          )}
        >
          {showBoxes ? (
            <label className="flex items-center gap-3 px-4 py-2.5 text-xs text-muted-foreground max-md:min-h-[2.75rem]">
              <Checkbox
                checked={chosen.length === visible.length}
                indeterminate={
                  chosen.length > 0 && chosen.length < visible.length
                }
                onCheckedChange={(checked) =>
                  setSelected(
                    new Set(checked ? visible.map((item) => item.id) : []),
                  )
                }
              />
              Seleziona i movimenti mostrati
            </label>
          ) : null}
          {[...days].map(([day, items]) => (
            <section key={day}>
              <h2 className="flex justify-between gap-3 border-b bg-muted px-4 py-1.5 text-xs font-medium text-muted-foreground max-md:sticky max-md:top-(--top-bar) max-md:z-10">
                <span className="first-letter:uppercase">{dayIt(day)}</span>
                {/* Con un solo movimento il totale ripeterebbe l'importo. */}
                {items.length > 1 ? (
                  <span className="tabular-nums">
                    <Amount
                      cents={
                        totals(
                          countedTransactions(items, categories),
                          categories,
                        ).net
                      }
                      plus
                    />
                  </span>
                ) : null}
              </h2>
              <ul className="divide-y">
                {items.map((item) => (
                  <TransactionRow
                    key={item.id}
                    transaction={item}
                    leading={
                      showBoxes ? (
                        <Checkbox
                          aria-label={`Seleziona ${item.description}`}
                          checked={selected.has(item.id)}
                          onCheckedChange={(checked) => {
                            const next = new Set(selected);
                            if (checked) next.add(item.id);
                            else next.delete(item.id);
                            setSelected(next);
                          }}
                        />
                      ) : undefined
                    }
                    footer={
                      // Mentre si scelgono più movimenti, niente altre domande.
                      item.hintId && !selected.size && !selecting ? (
                        <div className="flex basis-full flex-wrap items-center gap-2 pb-2.5 text-xs text-muted-foreground md:pl-11">
                          <span className="min-w-0 flex-1">
                            Sembra un giroconto con «
                            {accounts.find(
                              (account) => account.id === item.hintAccountId,
                            )?.name ?? 'un altro conto'}
                            ».
                          </span>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={deciding}
                            onClick={() =>
                              void decide(
                                item,
                                '/transfers/link',
                                'Uniti come trasferimento',
                              )
                            }
                          >
                            Unisci
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={deciding}
                            onClick={() =>
                              void decide(
                                item,
                                '/transfers/dismiss',
                                'Restano separati',
                              )
                            }
                          >
                            Non lo è
                          </Button>
                        </div>
                      ) : undefined
                    }
                    onOpen={() => {
                      if (!isMobile || !selecting)
                        return setDialog({ kind: 'edit', transaction: item });
                      const next = new Set(selected);
                      if (!next.delete(item.id)) next.add(item.id);
                      setSelected(next);
                    }}
                  />
                ))}
              </ul>
            </section>
          ))}
          {rows.length > limit ? (
            <Button
              variant="ghost"
              className="m-2"
              onClick={() => setLimit(limit + PAGE)}
            >
              Mostra altri ({rows.length - limit} rimasti)
            </Button>
          ) : null}
        </Card>
      ) : (
        <EmptyState
          icon={ReceiptText}
          title={store.loading ? 'Leggo i movimenti…' : 'Nessun movimento'}
          description={
            store.loading
              ? 'Un momento: il periodo scelto non era ancora stato letto.'
              : active
                ? 'Nessun movimento corrisponde ai filtri scelti.'
                : `Non ci sono movimenti nel ${year}.`
          }
        />
      )}
      {filtering ? (
        <BottomSheet
          title="Filtri"
          onClose={() => setFiltering(false)}
          footer={
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={!active}
                onClick={() => set(EMPTY_FILTER)}
              >
                Azzera
              </Button>
              <Button className="flex-1" onClick={() => setFiltering(false)}>
                Mostra {movements(rows.length)}
              </Button>
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-4 pt-1">
            {fields.map(({ label, control }) => (
              <div
                key={label}
                className="grid min-w-0 gap-2 nth-[n+3]:col-span-2"
              >
                <span aria-hidden="true" className="text-sm font-medium">
                  {label}
                </span>
                {control}
              </div>
            ))}
          </div>
        </BottomSheet>
      ) : null}
      {dialog?.kind === 'edit' ? (
        <TransactionDialog
          transaction={dialog.transaction}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog?.kind === 'transfer' ? (
        <TransferDialog onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog?.kind === 'import' ? (
        <ImportDialog onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog?.kind === 'exceptional' ? (
        <ExceptionalDialog
          ids={ids}
          onClose={() => {
            setDialog(undefined);
            stopSelecting();
          }}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          title={`Eliminare ${movements(ids.length)}?`}
          description="L’operazione non si può annullare. Dei trasferimenti inseriti a mano si elimina anche l’altro lato."
          confirmLabel="Elimina"
          onConfirm={() =>
            bulk({ action: 'delete', ids }, 'Movimenti eliminati')
          }
          onClose={() => setDialog(undefined)}
        />
      ) : null}
    </>
  );
}
