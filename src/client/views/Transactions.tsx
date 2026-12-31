import { useDeferredValue, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  Link2,
  ReceiptText,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { exportCsv } from '@domain/csv';
import type { BulkInput, Transaction } from '@domain/model';
import {
  countedTransactions,
  EMPTY_FILTER,
  filterTransactions,
  totals,
  UNCATEGORIZED,
  type TransactionFilter,
} from '@domain/summary';
import { Amount } from '@/components/Amount';
import { ImportDialog } from '@/components/ImportDialog';
import {
  ConfirmDialog,
  EmptyState,
  PageHeader,
  useCategoryOptions,
  useMemberOptions,
  YearPicker,
} from '@/components/shared';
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
import { SearchableSelect, SelectField } from '@/components/ui/selection-field';
import { api } from '@/lib/api';
import { dayIt, monthIt, movements } from '@/lib/format';
import { useStore } from '@/lib/store';

const PAGE = 100;
type Dialog =
  | { kind: 'edit'; transaction: Transaction }
  | { kind: 'transfer' | 'import' | 'delete' };

function initialFilter(): TransactionFilter {
  const query = new URLSearchParams(location.search);
  return {
    ...EMPTY_FILTER,
    month: query.get('mese') ?? '',
    categoryId: query.get('categoria') ?? '',
    accountId: query.get('conto') ?? '',
    memberId: query.get('persona') ?? '',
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
  const { accounts, act, categories, members, transactions, year } = store;
  const [filter, setFilter] = useState(initialFilter);
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>();
  const memberOptions = useMemberOptions('Tutte le persone');
  const paidByOptions = useMemberOptions('Nessuno');
  const categoryOptions = useCategoryOptions();

  const deferred = useDeferredValue(filter);
  const rows = useMemo(
    () => filterTransactions(transactions, categories, deferred),
    [transactions, categories, deferred],
  );
  const sum = useMemo(
    () => totals(countedTransactions(rows, categories)),
    [rows, categories],
  );
  const set = (change: Partial<TransactionFilter>) => {
    setFilter((current) => ({ ...current, ...change }));
    setLimit(PAGE);
    setSelected(new Set());
  };
  const active = Object.values(filter).some(Boolean);

  // Solo ciò che si vede può essere selezionato e modificato insieme.
  const visible = rows.slice(0, limit);
  const chosen = visible.filter((item) => selected.has(item.id));
  const ids = chosen.map((item) => item.id);
  const bulk = async (input: BulkInput, done: string) => {
    if (await act(() => api('POST', '/transactions/bulk', input), done))
      setSelected(new Set());
  };
  const [first, second] = chosen;
  const linkable =
    chosen.length === 2 &&
    first!.amount === -second!.amount &&
    first!.accountId !== second!.accountId &&
    !first!.transferId &&
    !second!.transferId;

  const days = new Map<string, Transaction[]>();
  for (const item of visible)
    days.set(item.date, [...(days.get(item.date) ?? []), item]);

  return (
    <>
      <PageHeader title="Movimenti">
        <Button
          variant="outline"
          onClick={() => setDialog({ kind: 'transfer' })}
        >
          <ArrowLeftRight aria-hidden="true" />
          Trasferimento
        </Button>
        <Button variant="outline" onClick={() => setDialog({ kind: 'import' })}>
          <Upload aria-hidden="true" />
          Importa
        </Button>
        <Button
          variant="outline"
          disabled={!rows.length}
          onClick={() =>
            download(
              `cash-${filter.month || year}.csv`,
              exportCsv(rows, { accounts, categories, members }),
            )
          }
        >
          <Download aria-hidden="true" />
          Esporta CSV
        </Button>
      </PageHeader>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
        <InputGroup className="col-span-2 md:col-span-4 lg:col-span-7">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Cerca nei movimenti"
            placeholder="Cerca per descrizione, note, categoria o importo"
            value={filter.query}
            onChange={(event) => set({ query: event.target.value })}
          />
        </InputGroup>
        <YearPicker />
        <SelectField
          className="w-full"
          aria-label="Mese"
          options={[
            { value: '', label: 'Tutto l’anno' },
            ...Array.from({ length: 12 }, (_, index) => {
              const value = `${year}-${String(index + 1).padStart(2, '0')}`;
              return { value, label: monthIt(value) };
            }),
          ]}
          value={filter.month}
          onValueChange={(month) => set({ month })}
        />
        <SelectField
          className="w-full"
          aria-label="Tipo"
          options={[
            { value: '', label: 'Tutti i tipi' },
            { value: 'expense', label: 'Uscite' },
            { value: 'income', label: 'Entrate' },
            { value: 'transfer', label: 'Trasferimenti' },
          ]}
          value={filter.direction}
          onValueChange={(direction) =>
            set({ direction: direction as TransactionFilter['direction'] })
          }
        />
        <SelectField
          className="w-full"
          aria-label="Conto"
          options={[
            { value: '', label: 'Tutti i conti' },
            ...accounts.map((item) => ({ value: item.id, label: item.name })),
          ]}
          value={filter.accountId}
          onValueChange={(accountId) => set({ accountId })}
        />
        <SearchableSelect
          aria-label="Categoria"
          options={[
            { value: '', label: 'Tutte le categorie' },
            { value: UNCATEGORIZED, label: 'Senza categoria' },
            ...categoryOptions,
          ]}
          value={filter.categoryId}
          onValueChange={(categoryId) => set({ categoryId })}
        />
        <SelectField
          className="w-full"
          aria-label="Pagato da"
          options={memberOptions}
          value={filter.memberId}
          onValueChange={(memberId) => set({ memberId })}
        />
        <Button
          variant="ghost"
          disabled={!active}
          onClick={() => set(EMPTY_FILTER)}
        >
          <X aria-hidden="true" />
          Azzera filtri
        </Button>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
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
      </p>
      {chosen.length ? (
        <div
          role="toolbar"
          aria-label="Azioni sui movimenti selezionati"
          className="sticky top-16 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-popover p-2 shadow-md"
        >
          <span className="px-1 text-sm font-medium">
            {chosen.length === 1
              ? '1 selezionato'
              : `${chosen.length} selezionati`}
          </span>
          <div className="w-44">
            <SearchableSelect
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
            options={[{ value: '-', label: 'Pagato da…' }, ...paidByOptions]}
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
                ).then((ok) => ok && setSelected(new Set()))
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
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Annulla selezione"
            className="ml-auto"
            onClick={() => setSelected(new Set())}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ) : null}
      {rows.length ? (
        <Card className="gap-0 py-0">
          <label className="flex items-center gap-3 px-4 py-2.5 text-xs text-muted-foreground">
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
          {[...days].map(([day, items]) => (
            <section key={day}>
              <h2 className="border-y bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground first-letter:uppercase">
                {dayIt(day)}
              </h2>
              <ul className="divide-y">
                {items.map((item) => (
                  <TransactionRow
                    key={item.id}
                    transaction={item}
                    leading={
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
                    }
                    onOpen={() =>
                      setDialog({ kind: 'edit', transaction: item })
                    }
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
          title="Nessun movimento"
          description={
            active
              ? 'Nessun movimento corrisponde ai filtri scelti.'
              : `Non ci sono movimenti nel ${year}.`
          }
        />
      )}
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
