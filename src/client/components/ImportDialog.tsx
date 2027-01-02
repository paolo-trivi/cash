import { useId, useRef, useState } from 'react';
import { parseCashCsv, type CashCsvRow } from '@domain/csv';
import type { ImportInput, ImportResult, ImportRow } from '@domain/model';
import { MAX_IMPORT_ROWS } from '@domain/model';
import { matchRule } from '@domain/rules';
import {
  isRevolutCsv,
  parseRevolutCsv,
  parseWorkbook,
  type Statement,
} from '@domain/statements';
import { categoryLabel } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { dateIt, movements } from '@/lib/format';
import { useStore } from '@/lib/store';
import { readWorkbook } from '@/lib/xlsx';
import { ChoiceField, FormDialog, useAccountOptions } from './shared';

type Parsed = { fileName: string } & (
  { kind: 'bank'; statement: Statement } | { kind: 'cash'; rows: CashCsvRow[] }
);

async function parseFile(file: File): Promise<Parsed> {
  const fileName = file.name;
  if (/\.xlsx$/i.test(fileName))
    return {
      fileName,
      kind: 'bank',
      statement: parseWorkbook(await readWorkbook(await file.arrayBuffer())),
    };
  if (!/\.csv$/i.test(fileName))
    throw new Error(
      'Cash non legge questo tipo di file: scegli quello Excel (.xlsx) o CSV (.csv) scaricato dalla banca.',
    );
  const text = await file.text();
  return isRevolutCsv(text)
    ? { fileName, kind: 'bank', statement: parseRevolutCsv(text, fileName) }
    : { fileName, kind: 'cash', rows: parseCashCsv(text) };
}

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { me, accounts, members, categories, rules, reload } = useStore();
  const accountOptions = useAccountOptions();
  const [parsed, setParsed] = useState<Parsed>();
  const [error, setError] = useState<string>();
  const [accountId, setAccountId] = useState('');
  const fileId = useId();
  // Solo l'ultimo file scelto conta: uno grande può finire di leggersi dopo.
  const latest = useRef(0);

  const choose = async (file: File | undefined) => {
    const request = ++latest.current;
    setParsed(undefined);
    setError(undefined);
    if (!file) return;
    try {
      const next = await parseFile(file);
      if (request !== latest.current) return;
      const count =
        next.kind === 'bank' ? next.statement.rows.length : next.rows.length;
      if (!count)
        throw new Error(
          'Nel file non ci sono movimenti: controlla di aver scelto quello giusto.',
        );
      if (count > MAX_IMPORT_ROWS)
        throw new Error(
          `Il file ha più di ${MAX_IMPORT_ROWS} movimenti: dividilo in periodi più brevi.`,
        );
      setParsed(next);
      const sameBank =
        next.kind === 'bank'
          ? accounts.filter(
              (item) => !item.archived && item.bank === next.statement.bank,
            )
          : [];
      setAccountId(sameBank.length === 1 ? sameBank[0]!.id : '');
    } catch (cause) {
      if (request === latest.current) setError((cause as Error).message);
    }
  };

  const account = accounts.find((item) => item.id === accountId);
  const same = (a: string, b: string) =>
    a.localeCompare(b, 'it', { sensitivity: 'accent' }) === 0;
  const unknownAccounts = new Set<string>();
  const unknownCategories = new Set<string>();
  const unknownMembers = new Set<string>();
  const needsAccount =
    parsed?.kind === 'bank' || parsed?.rows.some((row) => !row.account);

  const rows: ImportRow[] =
    parsed?.kind === 'bank'
      ? parsed.statement.rows.map((row) => ({
          ...row,
          accountId,
          categoryId: matchRule(row.description, rules),
          paidBy: account?.ownerId ?? me.id,
          excluded: false,
          transferId: null,
        }))
      : (parsed?.rows ?? []).map(
          ({ account: name, category, paidBy, ...row }) => {
            const target = name
              ? accounts.find((item) => same(item.name, name))?.id
              : accountId;
            if (target === undefined) unknownAccounts.add(name);
            const categoryId = category
              ? categories.find((item) =>
                  same(categoryLabel(categories, item.id), category),
                )?.id
              : matchRule(row.description, rules);
            if (categoryId === undefined) unknownCategories.add(category);
            const member = paidBy
              ? members.find(
                  (item) =>
                    same(item.email ?? '', paidBy) || same(item.name, paidBy),
                )?.id
              : null;
            if (member === undefined) unknownMembers.add(paidBy);
            return {
              ...row,
              accountId: target ?? '',
              categoryId: categoryId ?? null,
              paidBy: member ?? null,
            };
          },
        );
  const statement = parsed?.kind === 'bank' ? parsed.statement : undefined;
  const skipped = Object.entries(statement?.skipped ?? {});
  const categorized = rows.filter((row) => row.categoryId).length;

  return (
    <FormDialog
      title="Importa movimenti"
      description="Scegli il file scaricato dalla banca: Excel per Fineco e Intesa Sanpaolo, CSV per Revolut. Va bene anche un file esportato da Cash. I movimenti già presenti non si ripetono."
      submitLabel={
        rows.length ? `Importa ${movements(rows.length)}` : 'Importa'
      }
      disabled={
        !rows.length ||
        unknownAccounts.size > 0 ||
        rows.some((row) => !row.accountId)
      }
      onSubmit={async () => {
        const result = await api<ImportResult>('POST', '/imports', {
          fileName: parsed!.fileName.slice(0, 255),
          rows,
          coverage: statement?.period
            ? { accountId, ...statement.period }
            : null,
        } satisfies ImportInput);
        await reload();
        toast.add({
          type: 'success',
          title: `Aggiunti: ${movements(result.added)}`,
          description: `Già presenti: ${result.present}.`,
        });
      }}
      onClose={onClose}
    >
      <Field>
        <FieldLabel htmlFor={fileId}>File</FieldLabel>
        <Input
          id={fileId}
          type="file"
          accept=".xlsx,.csv"
          onChange={(event) => void choose(event.target.files?.[0])}
        />
        <FieldDescription>
          Il file resta su questo dispositivo: a Cash arrivano solo i movimenti.
        </FieldDescription>
      </Field>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      {parsed ? (
        <>
          {needsAccount ? (
            <ChoiceField
              label={
                statement
                  ? `Conto ${statement.bank}`
                  : 'Conto per i movimenti che non ne hanno uno'
              }
              options={[
                { value: '', label: 'Scegli il conto…' },
                ...accountOptions,
              ]}
              value={accountId}
              onChange={setAccountId}
            />
          ) : null}
          {unknownAccounts.size ? (
            <p role="alert" className="text-destructive">
              In Cash mancano questi conti. Creali prima in Conti, con lo stesso
              nome: {[...unknownAccounts].join(', ')}.
            </p>
          ) : null}
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {statement?.period ? (
              <li>
                Periodo: {dateIt(statement.period.from)} –{' '}
                {dateIt(statement.period.to)}
              </li>
            ) : null}
            <li>
              {categorized} con categoria, {rows.length - categorized} senza
            </li>
            {skipped.map(([reason, count]) => (
              <li key={reason}>
                {count} non importati: {reason.toLowerCase()}
              </li>
            ))}
            {unknownCategories.size ? (
              <li>
                Categorie che in Cash non ci sono, da scegliere dopo:{' '}
                {[...unknownCategories].join(', ')}
              </li>
            ) : null}
            {unknownMembers.size ? (
              <li>
                Persone che in Cash non ci sono:{' '}
                {[...unknownMembers].join(', ')}
              </li>
            ) : null}
          </ul>
          <ul
            aria-label="Primi movimenti del file"
            className="divide-y rounded-lg border"
          >
            {rows.slice(0, 5).map((row, index) => (
              <li key={index} className="flex gap-3 px-3 py-2">
                <span className="shrink-0 text-muted-foreground">
                  {dateIt(row.date)}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {row.description}
                </span>
                <span className="shrink-0 tabular-nums">
                  <Amount cents={row.amount} plus />
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </FormDialog>
  );
}
