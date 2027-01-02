import { Fragment, useDeferredValue, useMemo, useState } from 'react';
import { cn } from 'cn';
import {
  ArrowLeftRight,
  CalendarDays,
  Download,
  Link2,
  ListChecks,
  Plus,
  ReceiptText,
  RotateCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { localDate } from '@domain/dates';
import { exportCsv } from '@domain/csv';
import type { BulkInput, Transaction } from '@domain/model';
import { FAMILY, inScope, scopes, scopeTitle } from '@domain/owners';
import { periodRange } from '@domain/periods';
import {
  countedTransactions,
  exceptionalTransactions,
  filterTransactions,
  totals,
  UNCATEGORIZED,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { BottomSheet } from '@/components/BottomSheet';
import { CategorySelect } from '@/components/CategorySelect';
import { ExceptionalDialog } from '@/components/Exceptional';
import { FilterChip } from '@/components/FilterChip';
import { ImportDialog } from '@/components/ImportDialog';
import {
  ConfirmDialog,
  EmptyState,
  PageHeader,
  useCategoryOptions,
  useMemberOptions,
} from '@/components/shared';
import { ViewChip } from '@/components/PersonView';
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
import { useTransactionsIn } from '@/hooks/use-transactions-in';
import { api, SessionExpired } from '@/lib/api';
import { movements, periodIt } from '@/lib/format';
import {
  activeAccounts,
  activePeriod,
  changeBase,
  chooseAccounts,
  dayTitle,
  filterFromUrl,
  hintRows,
  isPeriodChosen,
  monthChoices,
  type MovementFilter,
  periodChoices,
  periodLabel,
  rangeToRead,
  START_FILTER,
  startPeriod,
  withoutAccounts,
  withoutPeriod,
  withPeriod,
  withQuery,
} from '@/lib/movement-filter';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

const PAGE = 100;
type Dialog =
  | { kind: 'edit'; transaction: Transaction }
  | { kind: 'new' | 'transfer' | 'import' | 'delete' | 'exceptional' };

const NO_FILTERS = {
  accountId: null,
  categoryId: '',
  memberId: '',
  direction: '',
} as const;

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
  const { accounts, act, categories, members, scope, setScope, years } =
    useStore();
  const today = localDate();
  const [filter, setFilter] = useState(() =>
    filterFromUrl(location.search, today),
  );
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

  const searching = Boolean(filter.query.trim());
  const period = activePeriod(filter, today);
  const label = periodLabel(period, today);
  const accountId = activeAccounts(filter, scope);
  const read = useTransactionsIn(rangeToRead(period, years));
  // Finché il periodo nuovo non è stato letto resta a schermo l'elenco di
  // prima, con i suoi numeri veri: mai «0 €» o «nessun movimento» provvisori.
  const [shown, setShown] = useState<{
    transactions: Transaction[];
    period: string;
    filter: MovementFilter;
    accountId: string;
  }>();
  if (
    read.ready &&
    (shown?.transactions !== read.rows ||
      shown.period !== period ||
      shown.filter !== filter ||
      shown.accountId !== accountId)
  )
    setShown({ transactions: read.rows, period, filter, accountId });
  const deferred = useDeferredValue(shown);
  const rows = useMemo(
    () =>
      deferred
        ? filterTransactions(deferred.transactions, categories, accounts, {
            ...deferred.filter,
            period: deferred.period,
            accountId: deferred.accountId,
          })
        : [],
    [categories, accounts, deferred],
  );
  const onlyExceptional = deferred?.filter.direction === 'exceptional';
  const { sum, apart } = useMemo(() => {
    const exceptional = exceptionalTransactions(rows, categories);
    return onlyExceptional
      ? { sum: totals(exceptional, categories), apart: 0 }
      : {
          sum: totals(countedTransactions(rows, categories), categories),
          apart: totals(exceptional, categories).net,
        };
  }, [rows, categories, onlyExceptional]);
  const change = (next: MovementFilter) => {
    setFilter(next);
    setLimit(PAGE);
    setSelected(new Set());
  };
  const set = (part: Partial<Omit<MovementFilter, 'period' | 'query'>>) =>
    change({ ...filter, ...part });
  /** Una scelta sui conti, che può cambiare la vista di tutta l'app. */
  const decideAccounts = (next: ReturnType<typeof withoutAccounts>) => {
    change(next.filter);
    if (next.scope !== undefined) setScope(next.scope);
  };
  const pickPeriod = (value: string) =>
    change(withPeriod(filter, value, today));

  // I pagamenti in sospeso sono di questi giorni e non hanno una categoria.
  const range = period ? periodRange(period) : undefined;
  const showPending =
    (!range || (range.from <= today && today <= range.to)) &&
    !searching &&
    !filter.direction &&
    !filter.categoryId &&
    !filter.memberId;
  // Solo ciò che si vede può essere selezionato e modificato insieme.
  const visible = rows.slice(0, limit);
  const asked = hintRows(visible);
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
        className="[&::-webkit-search-cancel-button]:hidden"
        value={filter.query}
        onChange={(event) => change(withQuery(filter, event.target.value))}
      />
      {filter.query ? (
        <InputGroupAddon align="inline-end">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Cancella la ricerca"
            onClick={() => change(withQuery(filter, ''))}
          >
            <X aria-hidden="true" />
          </Button>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
  const base = periodChoices(period, years, today);
  const month = monthChoices(period, today);
  const people = scopes(accounts, members);
  const everyone = accounts.some((item) => item.child)
    ? 'Tutti, tranne i figli'
    : 'Tutti i conti';
  const choices = {
    direction: [
      { value: '', label: 'Tutti i tipi' },
      { value: 'expense', label: 'Uscite' },
      { value: 'income', label: 'Entrate' },
      { value: 'transfer', label: 'Trasferimenti' },
      { value: 'exceptional', label: 'Eccezionali' },
      { value: 'hint', label: 'Giroconti da confermare' },
    ],
    accountId: [
      { value: FAMILY, label: everyone },
      ...people.map((item) => ({
        value: item.value,
        label: scopeTitle(item),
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
  // Al computer ogni scelta è larga quanto ciò che dice.
  const width = isMobile ? 'w-full' : 'max-w-80';
  const select = (key: keyof typeof choices, label: string) => ({
    label,
    control: (
      <SelectField
        className={width}
        aria-label={label}
        options={choices[key]}
        value={key === 'accountId' ? accountId : filter[key]}
        onValueChange={(value) =>
          key === 'accountId'
            ? decideAccounts(
                chooseAccounts(
                  filter,
                  value,
                  people.map((item) => item.value),
                ),
              )
            : set({ [key]: value })
        }
      />
    ),
  });
  const fields = [
    {
      label: 'Periodo',
      control: (
        <SelectField
          className={width}
          aria-label="Periodo"
          {...base}
          onValueChange={(value) => pickPeriod(changeBase(period, value))}
        />
      ),
    },
    {
      label: 'Mese',
      control: (
        <SelectField
          className={width}
          aria-label="Mese"
          {...month}
          onValueChange={pickPeriod}
        />
      ),
    },
    select('direction', 'Tipo'),
    select('accountId', 'Conto'),
    {
      label: 'Categoria',
      control: (
        <div className={width}>
          <CategorySelect
            aria-label="Categoria"
            options={choices.categoryId}
            value={filter.categoryId}
            onValueChange={(categoryId) => set({ categoryId })}
          />
        </div>
      ),
    },
    select('memberId', 'Pagato da'),
  ];
  const chips = (Object.keys(choices) as (keyof typeof choices)[]).flatMap(
    (key) => {
      const ofAccounts = key === 'accountId';
      const value = ofAccounts ? accountId : filter[key];
      // Tutta la famiglia si dice solo quando la vista è un'altra.
      if (!value && !(ofAccounts && scope)) return [];
      return {
        key,
        label: value
          ? (choices[key].find((item) => item.value === value)?.label ?? value)
          : 'Tutta la famiglia',
        // Lo stesso segno che la vista ha nelle altre sezioni.
        icon:
          ofAccounts && (!value || people.some((item) => item.value === value))
            ? Users
            : undefined,
        onRemove: () =>
          ofAccounts
            ? decideAccounts(withoutAccounts(filter, scope))
            : set({ [key]: '' }),
      };
    },
  );
  const clear = () => {
    change(START_FILTER);
    setScope(FAMILY);
  };
  const periodChosen = isPeriodChosen(filter);
  const activeFilters = chips.length + (periodChosen ? 1 : 0);
  const active = Boolean(activeFilters || filter.query);
  // Di quali movimenti sono i totali, con le date: l'etichetta non le dice.
  const count = movements(rows.length);
  const summary = !read.ready
    ? read.error
      ? 'Qui sotto c’è ancora l’elenco di prima.'
      : searching && !period
        ? 'Cerco in tutti i periodi…'
        : 'Leggo i movimenti…'
    : period
      ? `${count} · ${periodIt(period)}`
      : searching
        ? `Cerco in tutti i periodi · ${count}`
        : `${count} · tutti i periodi`;
  // Un archivio ancora vuoto non ha nulla da cercare, filtrare o sommare.
  const empty = !years.length && !rows.length;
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
            disabled: !rows.length || !read.ready,
            onClick: () =>
              download(
                `cash-${period || 'tutti'}.csv`,
                exportCsv(rows, { accounts, categories, members }),
              ),
          },
        ]}
      >
        {/* Sul telefono sta con gli altri filtri, qui sotto. */}
        {!isMobile && accountId === scope ? (
          <ViewChip
            onRemove={() => decideAccounts(withoutAccounts(filter, scope))}
          />
        ) : null}
      </PageHeader>
      {empty ? null : isMobile ? (
        <div className="-mb-2 grid gap-1">
          <div className="flex gap-2">
            {search}
            <Button
              variant="outline"
              className="px-3"
              aria-label={
                activeFilters ? `Filtri, ${activeFilters} attivi` : 'Filtri'
              }
              onClick={() => setFiltering(true)}
            >
              <SlidersHorizontal aria-hidden="true" />
              {activeFilters ? (
                <span className="grid size-5 place-items-center rounded-full bg-primary text-xs text-foreground dark:text-primary-foreground">
                  {activeFilters}
                </span>
              ) : null}
            </Button>
          </div>
          <ul
            aria-label="Periodo e filtri attivi"
            className="flex flex-wrap gap-x-2"
          >
            <li className="max-w-full">
              {periodChosen ? (
                <FilterChip
                  label={label}
                  icon={CalendarDays}
                  action="remove"
                  aria-label={`Togli il periodo ${label}`}
                  onClick={() => change(withoutPeriod(filter))}
                />
              ) : (
                <FilterChip
                  label={label}
                  icon={CalendarDays}
                  action="open"
                  aria-label={`Periodo: ${label}. Cambia`}
                  onClick={() => setFiltering(true)}
                />
              )}
            </li>
            {chips.map(({ key, label, icon, onRemove }) => (
              <li key={key} className="max-w-full">
                <FilterChip
                  label={label}
                  icon={icon}
                  action="remove"
                  aria-label={`Togli il filtro ${label}`}
                  onClick={onRemove}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="grid gap-2">
          {search}
          <div className="flex flex-wrap gap-2">
            {fields.map(({ label, control }) => (
              <Fragment key={label}>{control}</Fragment>
            ))}
            <Button variant="ghost" disabled={!active} onClick={clear}>
              <X aria-hidden="true" />
              Azzera filtri
            </Button>
          </div>
        </div>
      )}
      {read.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
        >
          <p className="min-w-0 flex-1">{read.error.message}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              read.error instanceof SessionExpired
                ? location.reload()
                : read.retry()
            }
          >
            <RotateCw aria-hidden="true" />
            {read.error instanceof SessionExpired
              ? 'Entra di nuovo'
              : 'Riprova'}
          </Button>
        </div>
      ) : null}
      {empty ? null : (
        <div className="grid gap-2 md:flex md:flex-wrap md:gap-x-4 md:text-sm md:text-muted-foreground">
          <p role="status" className="text-sm text-muted-foreground">
            {summary}
          </p>
          <dl
            className={cn(
              // Tre colonne; con importi lunghissimi una scende sotto.
              'flex flex-wrap gap-2 md:gap-x-4',
              // Tre zeri sopra «nessun movimento» non dicono altro.
              !rows.length && 'hidden md:hidden',
              !read.ready && 'opacity-50',
            )}
          >
            {(
              [
                ['Entrate', sum.income],
                ['Uscite', sum.expense],
                ['Differenza', sum.net],
              ] as const
            ).map(([label, cents]) => (
              <div
                key={label}
                className="max-md:min-w-[calc((100%-1.25rem)/3)] md:flex md:gap-1"
              >
                <dt className="text-xs text-muted-foreground md:text-sm">
                  {label}
                </dt>
                <dd className="tabular-nums max-md:text-[0.9375rem] max-md:font-semibold max-md:tracking-tight">
                  <Amount cents={cents} />
                </dd>
              </div>
            ))}
            {apart ? (
              <div className="flex gap-1.5 text-xs text-muted-foreground max-md:basis-full md:text-sm">
                <dt>Eccezionali, a parte:</dt>
                <dd className="tabular-nums">
                  <Amount cents={apart} plus />
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      )}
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
        <PendingPayments accounts={inScope(accounts, accountId)} />
      ) : null}
      {rows.length ? (
        // `clip` taglia gli angoli senza fermare le date che restano in alto.
        <Card
          className={cn(
            'gap-0 overflow-clip py-0 transition-opacity motion-reduce:transition-none',
            !read.ready && 'opacity-50',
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
                <span className="first-letter:uppercase">
                  {dayTitle(day, today)}
                </span>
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
                      asked.has(item.id) && !selected.size && !selecting ? (
                        <div className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1 pb-2.5 pl-12 text-xs text-muted-foreground md:pl-18">
                          <span className="min-w-0 wrap-anywhere max-md:basis-full">
                            Sembra un giroconto con «
                            {accounts.find(
                              (account) => account.id === item.hintAccountId,
                            )?.name ?? 'un altro conto'}
                            ».
                          </span>
                          <Button
                            size="sm"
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
                            size="sm"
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
        <NothingHere
          reading={read.ready && deferred ? undefined : summary}
          failed={Boolean(read.error)}
          query={deferred?.filter.query.trim() ?? ''}
          period={deferred?.period ?? period}
          filtered={chips.length > 0}
          onPeriod={() =>
            change(
              searching ? withoutPeriod(filter) : withPeriod(filter, '', today),
            )
          }
          onFilters={() => {
            set(NO_FILTERS);
            setScope(FAMILY);
          }}
          onQuery={() => change(withQuery(filter, ''))}
          onAdd={() => setDialog({ kind: 'new' })}
          onImport={() => setDialog({ kind: 'import' })}
        />
      )}
      {filtering ? (
        <BottomSheet
          title="Filtri"
          onClose={() => setFiltering(false)}
          footer={
            <div className="flex gap-2">
              <Button variant="outline" disabled={!active} onClick={clear}>
                Azzera
              </Button>
              <Button className="flex-1" onClick={() => setFiltering(false)}>
                {read.ready ? `Mostra ${count}` : 'Leggo i movimenti…'}
              </Button>
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-4 pt-1">
            {fields.map(({ label, control }) => (
              <div
                key={label}
                className={cn(
                  'grid min-w-0 gap-2 nth-[n+3]:col-span-2',
                  // Due date per esteso non stanno in mezza riga.
                  base.value.length > 7 &&
                    base.value !== startPeriod(today) &&
                    'col-span-2',
                )}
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
      {dialog?.kind === 'new' ? (
        <TransactionDialog onClose={() => setDialog(undefined)} />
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

/** Nessuna riga: si dice dove si è guardato e cosa si può fare. */
function NothingHere({
  reading,
  failed,
  query,
  period,
  filtered,
  onPeriod,
  onFilters,
  onQuery,
  onAdd,
  onImport,
}: {
  /** Cosa si sta leggendo, finché non si sa se c'è qualcosa. */
  reading: string | undefined;
  failed: boolean;
  query: string;
  period: string;
  /** Vero se c'è un filtro oltre al periodo e alla ricerca. */
  filtered: boolean;
  onPeriod: () => void;
  onFilters: () => void;
  onQuery: () => void;
  onAdd: () => void;
  onImport: () => void;
}) {
  const { accounts, years } = useStore();
  // L'errore è già scritto sopra, con il suo pulsante.
  if (failed) return null;
  if (reading)
    return (
      <EmptyState
        icon={ReceiptText}
        title={reading}
        description="Un momento: questi movimenti non erano ancora stati letti."
      />
    );
  if (!accounts.length)
    return (
      <EmptyState
        icon={ReceiptText}
        title="Ancora nessun movimento"
        description="Qui vedrai entrate e uscite. Per cominciare serve un conto: poi potrai aggiungere movimenti a mano o importare un estratto conto."
      >
        <Button onClick={() => navigate('/conti')}>Crea un conto</Button>
      </EmptyState>
    );
  if (!years.length)
    return (
      <EmptyState
        icon={ReceiptText}
        title="Ancora nessun movimento"
        description="Qui vedrai entrate e uscite. Aggiungi il primo a mano, oppure importa l’estratto conto della banca."
      >
        <Button onClick={onAdd}>
          <Plus aria-hidden="true" />
          Aggiungi un movimento
        </Button>
        <Button variant="outline" onClick={onImport}>
          <Upload aria-hidden="true" />
          Importa un estratto conto
        </Button>
      </EmptyState>
    );
  const where = period
    ? `Periodo: ${periodLabel(period, localDate())}.`
    : query
      ? 'Ho cercato in tutti i periodi.'
      : 'Ho guardato in tutti i periodi.';
  const why = filtered
    ? ' Ci sono anche altri filtri attivi.'
    : // Il denaro dei figli è fuori dall'elenco di partenza, e qui va detto.
      !period && accounts.some((item) => item.child)
      ? ' I conti dei figli sono a parte: si scelgono nei filtri.'
      : '';
  return (
    <EmptyState
      icon={query ? Search : ReceiptText}
      title={query ? `Nessun risultato per «${query}»` : 'Nessun movimento'}
      description={where + why}
    >
      {period ? (
        <Button onClick={onPeriod}>
          {query ? 'Cerca in tutti i periodi' : 'Guarda tutti i periodi'}
        </Button>
      ) : null}
      {filtered ? (
        <Button variant={period ? 'outline' : 'default'} onClick={onFilters}>
          Togli i filtri
        </Button>
      ) : null}
      {query && !period && !filtered ? (
        <Button variant="outline" onClick={onQuery}>
          Cancella la ricerca
        </Button>
      ) : null}
    </EmptyState>
  );
}
