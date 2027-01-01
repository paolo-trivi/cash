import { useState } from 'react';
import { CircleCheck, Plus, Trash2, TriangleAlert } from 'lucide-react';
import type { TaxRate } from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import { yearlyRefund } from '@domain/tax-refunds';
import { Amount } from '@/components/Amount';
import {
  ChoiceField,
  ConfirmDialog,
  FormDialog,
  TextField,
} from '@/components/shared';
import { requireCents } from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useStore } from '@/lib/store';
import type { TaxDraft } from '@/lib/tax';

type Fields = Record<keyof TaxRate, string>;
interface Row extends Fields {
  key: number;
}

const toRow = (rate: TaxRate, key: number): Row => ({
  key,
  description: rate.description,
  year: String(rate.year ?? ''),
  spent: plainEuro(rate.spent).replace(/,00$/, ''),
  percent: String(rate.percent),
  installment: String(rate.installment),
  installments: String(rate.installments),
});
const whole = (text: string) =>
  /^\d{1,4}$/.test(text.trim()) ? Number(text) : NaN;

/** Quanto vale la rata mentre si scrive; `undefined` se manca qualcosa. */
function amountOf(row: Row): number | undefined {
  const spent = parseEuro(row.spent);
  const amount =
    spent &&
    yearlyRefund({
      spent,
      percent: whole(row.percent),
      installments: whole(row.installments),
    });
  return amount && Number.isFinite(amount) ? amount : undefined;
}

function toRate(row: Row): TaxRate {
  const rate = {
    description: row.description.trim(),
    year: row.year.trim() ? whole(row.year) : null,
    spent: requireCents(row.spent),
    percent: whole(row.percent),
    installment: whole(row.installment),
    installments: whole(row.installments),
  };
  const { description, year, percent, installment, installments } = rate;
  if (
    !description ||
    Number.isNaN(year) ||
    !(percent >= 1 && percent <= 110) ||
    !(installment >= 1 && installment <= installments && installments <= 20)
  )
    throw new Error(
      `Controlla «${description || 'la spesa senza nome'}»: servono nome, percentuale e una rata come 3 di 10.`,
    );
  return rate;
}

function RateFields({
  row,
  onChange,
  onRemove,
}: {
  row: Row;
  onChange: (row: Row) => void;
  onRemove: () => void;
}) {
  const field = (name: keyof Fields) => ({
    value: row[name],
    onChange: (value: string) => onChange({ ...row, [name]: value }),
  });
  return (
    <div className="grid gap-3 border-t p-3">
      <TextField
        label="Spesa"
        {...field('description')}
        maxLength={120}
        placeholder="Ristrutturazione, mobili…"
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Importo speso (€)"
          {...field('spent')}
          inputMode="decimal"
        />
        <TextField
          label="Anno della spesa"
          {...field('year')}
          inputMode="decimal"
          maxLength={4}
        />
      </div>
      <div className="grid grid-cols-3 items-end gap-3">
        <TextField
          label="Detrazione (%)"
          {...field('percent')}
          inputMode="decimal"
          maxLength={3}
        />
        <TextField
          label="Rata"
          {...field('installment')}
          inputMode="decimal"
          maxLength={2}
        />
        <TextField
          label="Su quante"
          {...field('installments')}
          inputMode="decimal"
          maxLength={2}
        />
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="justify-self-start text-destructive"
        onClick={onRemove}
      >
        <Trash2 aria-hidden="true" />
        Togli questa spesa
      </Button>
    </div>
  );
}

/** Controlla e salva un 730, appena letto o già presente. */
export function TaxReturnDialog({
  draft,
  id,
  step,
  onSaved,
  onClose,
}: {
  draft: TaxDraft;
  /** Il 730 già salvato che si modifica. */
  id?: string;
  /** «1 di 2», quando il 730 è di due persone. */
  step?: string;
  /** Restituisce `false` se resta un’altra persona da controllare. */
  onSaved?: () => false | void;
  onClose: () => void;
}) {
  const { act, members, reload, taxReturns } = useStore();
  const [memberId, setMemberId] = useState(draft.memberId);
  const [year, setYear] = useState(String(draft.year));
  const [refund, setRefund] = useState(
    draft.refund === null ? '' : plainEuro(draft.refund),
  );
  const [rows, setRows] = useState(() => draft.rates.map(toRow));
  const [open, setOpen] = useState<number>();
  const [deleting, setDeleting] = useState(false);

  if (deleting)
    return (
      <ConfirmDialog
        title="Eliminare questo 730?"
        description="Spariscono anche le rate future calcolate da qui."
        confirmLabel="Elimina"
        onConfirm={() =>
          act(() => api('DELETE', `/tax-returns/${id}`), '730 eliminato')
        }
        onClose={onClose}
      />
    );
  const total = rows.reduce((sum, row) => sum + (amountOf(row) ?? 0), 0);
  const replaced = taxReturns.find(
    (item) =>
      item.id !== id &&
      item.memberId === memberId &&
      String(item.year) === year,
  );
  return (
    <FormDialog
      title={
        id ? 'Modifica il 730' : `Controlla il 730${step ? `, ${step}` : ''}`
      }
      disabled={!memberId}
      onSubmit={async () => {
        const value = whole(year);
        if (!(value >= 2000 && value <= 2100))
          throw new Error('Scrivi l’anno del rimborso, per esempio 2026.');
        const cents = refund.trim() ? parseEuro(refund) : null;
        if (cents === undefined || (cents ?? 0) < 0)
          throw new Error('Controlla il rimborso, per esempio 1.250,00.');
        const rates = rows.map(toRate);
        await api('PUT', '/tax-returns', {
          memberId,
          year: value,
          refund: cents,
          rates,
        });
        // Con un'altra persona o un altro anno, quello di prima non vale più.
        if (id && (memberId !== draft.memberId || value !== draft.year))
          await api('DELETE', `/tax-returns/${id}`);
        await reload();
        return onSaved?.();
      }}
      onClose={onClose}
      footer={
        id ? (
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
      {draft.verified ? (
        <p className="flex items-start gap-2 rounded-lg bg-primary/10 p-3 text-sm">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Le rate lette coincidono con le detrazioni calcolate nel tuo 730.
        </p>
      ) : null}
      {draft.doubts.length ? (
        <div role="status" className="rounded-lg border p-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            Da controllare
          </p>
          <ul className="mt-1 list-disc space-y-1 pl-6 text-muted-foreground">
            {draft.doubts.map((doubt) => (
              <li key={doubt}>{doubt}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <ChoiceField
        label="Di chi è"
        options={[
          ...(memberId ? [] : [{ value: '', label: 'Scegli la persona…' }]),
          ...members.map((item) => ({ value: item.id, label: item.name })),
        ]}
        value={memberId}
        onChange={setMemberId}
      />
      <div className="grid grid-cols-2 items-start gap-4">
        <TextField
          label="Anno del rimborso"
          value={year}
          onChange={setYear}
          inputMode="decimal"
          maxLength={4}
          required
        />
        <TextField
          label="Rimborso avuto (€)"
          value={refund}
          onChange={setRefund}
          inputMode="decimal"
          placeholder="Facoltativo"
        />
      </div>
      {replaced ? (
        <p className="text-sm text-muted-foreground">
          C’è già un 730 del {year} per questa persona: salvando lo sostituisci.
        </p>
      ) : null}
      <div className="grid gap-2">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <h3 className="font-medium">Spese a rate in questo 730</h3>
          <span className="text-muted-foreground tabular-nums">
            <Amount cents={total} /> l’anno
          </span>
        </div>
        <ul className="divide-y rounded-lg border">
          {rows.map((row) => {
            const amount = amountOf(row);
            return (
              <li key={row.key}>
                <button
                  type="button"
                  aria-expanded={open === row.key}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() =>
                    setOpen(open === row.key ? undefined : row.key)
                  }
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {row.description || 'Nuova spesa'}
                      {row.year ? ` ${row.year}` : ''}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      rata {row.installment || '…'} di {row.installments || '…'}{' '}
                      · {row.percent || '…'}% di{' '}
                      {parseEuro(row.spent) ? (
                        <Amount cents={parseEuro(row.spent)!} />
                      ) : (
                        '…'
                      )}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {amount === undefined ? '…' : <Amount cents={amount} />}
                  </span>
                </button>
                {open === row.key ? (
                  <RateFields
                    row={row}
                    onChange={(next) =>
                      setRows(
                        rows.map((item) =>
                          item.key === row.key ? next : item,
                        ),
                      )
                    }
                    onRemove={() =>
                      setRows(rows.filter((item) => item.key !== row.key))
                    }
                  />
                ) : null}
              </li>
            );
          })}
          <li>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() => {
                const key = Math.max(-1, ...rows.map((row) => row.key)) + 1;
                setRows([
                  ...rows,
                  {
                    key,
                    description: '',
                    year: '',
                    spent: '',
                    percent: '50',
                    installment: '1',
                    installments: '10',
                  },
                ]);
                setOpen(key);
              }}
            >
              <Plus aria-hidden="true" />
              Aggiungi una spesa
            </Button>
          </li>
        </ul>
      </div>
    </FormDialog>
  );
}
