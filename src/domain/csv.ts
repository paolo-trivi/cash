import { CHILD_USE_LABELS } from './children';
import { isIsoDate, italianDate } from './dates';
import { parseEuro, plainEuro } from './money';
import type { Account, Category, ChildUse, Member, Transaction } from './model';
import { categoryLabel } from './summary';

/** Lettore RFC 4180: virgolette, separatori e a capo dentro i campi. */
export function parseCsv(text: string, separator: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[index + 1] === '"') {
        field += '"';
        index++;
      } else quoted = false;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === separator) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index++;
      rows.push([...row, field]);
      row = [];
      field = '';
    } else field += char;
  }
  if (quoted) throw new Error('Il CSV ha virgolette non chiuse.');
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

const CASH_HEADERS = [
  'Data',
  'Ora',
  'Descrizione',
  'Importo',
  'Conto',
  'Categoria',
  'Pagato da',
  'Note',
  'Escluso',
  'Trasferimento',
  'ID',
  'Eccezionale',
  'Evento',
  'Soldi del figlio',
] as const;

// Un testo che inizia così verrebbe eseguito come formula da Excel.
const FORMULA = /^[=+\-@\t\r]/;
const protect = (text: string) => (FORMULA.test(text) ? `'${text}` : text);
const unprotect = (text: string) =>
  text.startsWith("'") && FORMULA.test(text.slice(1)) ? text.slice(1) : text;
const quote = (text: string) =>
  /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

/** CSV per Excel italiano: punto e virgola, virgola decimale, UTF-8 con BOM. */
export function exportCsv(
  transactions: Transaction[],
  refs: { accounts: Account[]; categories: Category[]; members: Member[] },
): string {
  const accounts = new Map(refs.accounts.map((item) => [item.id, item.name]));
  const members = new Map(
    refs.members.map((item) => [item.id, item.email ?? item.name]),
  );
  const rows = transactions.map((item) => [
    item.date,
    item.time ?? '',
    protect(item.description),
    plainEuro(item.amount),
    protect(accounts.get(item.accountId) ?? ''),
    item.categoryId
      ? protect(categoryLabel(refs.categories, item.categoryId))
      : '',
    protect(item.paidBy ? (members.get(item.paidBy) ?? '') : ''),
    protect(item.notes),
    item.excluded ? 'Sì' : 'No',
    item.transferId ?? '',
    item.id,
    item.exceptional === null ? '' : plainEuro(item.exceptional),
    protect(item.event ?? ''),
    item.childUse ? CHILD_USE_LABELS[item.childUse] : '',
  ]);
  return `\uFEFF${[[...CASH_HEADERS], ...rows]
    .map((cells) => cells.map(quote).join(';'))
    .join('\r\n')}\r\n`;
}

export interface CashCsvRow {
  id?: string;
  date: string;
  time?: string;
  description: string;
  amount: number;
  account: string;
  category: string;
  paidBy: string;
  notes: string;
  excluded: boolean;
  exceptional: number | null;
  event: string | null;
  childUse: ChildUse | null;
  transferId: string | null;
}

const childUseFrom = (label: string): ChildUse | null =>
  (Object.keys(CHILD_USE_LABELS) as ChildUse[]).find(
    (use) => CHILD_USE_LABELS[use].toLowerCase() === label.toLowerCase(),
  ) ?? null;

/** Obbligatorie solo Data, Descrizione e Importo: il file si può scrivere a mano. */
export function parseCashCsv(text: string): CashCsvRow[] {
  const [header, ...rows] = parseCsv(text, ';');
  const labels = (header ?? []).map((label) => label.trim());
  const missing = ['Data', 'Descrizione', 'Importo'].filter(
    (label) => !labels.includes(label),
  );
  if (missing.length)
    throw new Error(`Nel CSV mancano le colonne: ${missing.join(', ')}.`);
  return rows.map((cells, index) => {
    const get = (label: (typeof CASH_HEADERS)[number]) =>
      unprotect((cells[labels.indexOf(label)] ?? '').trim());
    const rawDate = get('Data');
    const date = isIsoDate(rawDate) ? rawDate : italianDate(rawDate);
    const amount = parseEuro(get('Importo'));
    const description = get('Descrizione');
    const exceptional = parseEuro(get('Eccezionale'));
    if (!date || !amount || !description)
      throw new Error(
        `Riga ${index + 2}: ${!date ? 'data' : !amount ? 'importo' : 'descrizione'} non valida. Nessun movimento importato.`,
      );
    return {
      ...(get('ID') ? { id: get('ID') } : {}),
      date,
      ...(get('Ora') ? { time: get('Ora') } : {}),
      description,
      amount,
      account: get('Conto'),
      category: get('Categoria'),
      paidBy: get('Pagato da'),
      notes: get('Note'),
      excluded: /^s[iì]$/i.test(get('Escluso')),
      exceptional: exceptional === undefined ? null : Math.abs(exceptional),
      event: get('Evento') || null,
      childUse: childUseFrom(get('Soldi del figlio')),
      transferId: get('Trasferimento') || null,
    };
  });
}
