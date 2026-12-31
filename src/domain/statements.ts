import { parseCsv } from './csv';
import { isoDate, italianDate, type DateRange } from './dates';
import type { Bank } from './model';
import { centsFromNumber, parseEuro } from './money';
import { normalizeDescription } from './rules';

/** Righe di un foglio: testo, numeri, date (mezzanotte UTC) o celle vuote. */
export type Cell = string | number | Date | null | undefined;
export interface Sheet {
  name: string;
  rows: Cell[][];
}

interface StatementRow {
  date: string;
  time?: string;
  description: string;
  notes: string;
  amount: number;
}
export interface Statement {
  bank: Bank;
  rows: StatementRow[];
  period?: DateRange;
  /** Righe non importate, contate per motivo. */
  skipped: Record<string, number>;
}

const isBlank = (cell: Cell) =>
  cell === null || cell === undefined || String(cell).trim() === '';
const text = (cell: Cell) => (isBlank(cell) ? '' : String(cell).trim());

function cellDate(cell: Cell): string | undefined {
  if (cell instanceof Date)
    return Number.isNaN(cell.getTime())
      ? undefined
      : cell.toISOString().slice(0, 10);
  // Il numero seriale di Excel: giorni dal 30 dicembre 1899.
  if (typeof cell === 'number')
    return cell > 0 && cell < 100_000
      ? new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86_400_000)
          .toISOString()
          .slice(0, 10)
      : undefined;
  return italianDate(text(cell));
}

const cellAmount = (cell: Cell): number | undefined =>
  typeof cell === 'number' ? centsFromNumber(cell) : parseEuro(text(cell));

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`${label} non valido.`);
  return value;
}

/** Trova la riga di intestazione e legge le celle per nome di colonna. */
function table(rows: Cell[][], headers: string[], file: string) {
  const start = rows.findIndex((row) => {
    const labels = row.map(text);
    return headers.every((header) => labels.includes(header));
  });
  if (start < 0)
    throw new Error(
      `Il file non ha le colonne di un estratto ${file}: ${headers.join(', ')}.`,
    );
  const labels = rows[start]!.map(text);
  return {
    preamble: rows.slice(0, start),
    body: rows.slice(start + 1).map((cells, index) => ({
      line: start + index + 2,
      get: (header: string): Cell => cells[labels.indexOf(header)],
    })),
  };
}

/** Un errore su una riga annulla tutto il file: meglio che un import parziale. */
function collect(
  statement: Statement,
  body: ReturnType<typeof table>['body'],
  read: (get: (header: string) => Cell) => StatementRow | string | null,
): Statement {
  for (const { line, get } of body) {
    let result: StatementRow | string | null;
    try {
      result = read(get);
      if (result && typeof result !== 'string') {
        result.description = normalizeDescription(result.description).slice(
          0,
          500,
        );
        result.notes = normalizeDescription(result.notes).slice(0, 1000);
        if (!result.description) throw new Error('Descrizione mancante.');
      }
    } catch (cause) {
      throw new Error(
        `Riga ${line}: ${cause instanceof Error ? cause.message : 'non valida.'} Nessun movimento importato.`,
        { cause },
      );
    }
    if (typeof result === 'string')
      statement.skipped[result] = (statement.skipped[result] ?? 0) + 1;
    else if (result?.amount) statement.rows.push(result);
    else if (result)
      statement.skipped['Importo zero'] =
        (statement.skipped['Importo zero'] ?? 0) + 1;
  }
  return statement;
}

const validRange = (
  from: string | undefined,
  to: string | undefined,
): { period?: DateRange } =>
  from && to && from <= to ? { period: { from, to } } : {};

function fineco(rows: Cell[][]): Statement {
  const { preamble, body } = table(
    rows,
    ['Data_Operazione', 'Entrate', 'Uscite', 'Descrizione', 'Stato'],
    'Fineco',
  );
  const period = preamble
    .flat()
    .map((cell) =>
      /Dal:?\s*(\d{2}\/\d{2}\/\d{4})\s+Al:?\s*(\d{2}\/\d{2}\/\d{4})/i.exec(
        text(cell),
      ),
    )
    .find(Boolean);
  return collect(
    {
      bank: 'Fineco',
      rows: [],
      skipped: {},
      ...(period
        ? validRange(italianDate(period[1]!), italianDate(period[2]!))
        : {}),
    },
    body,
    (get) => {
      const state = text(get('Stato'));
      if (!state && isBlank(get('Data_Operazione'))) return null;
      // Un movimento in attesa ha «-» al posto della data.
      if (state !== 'Contabilizzato') return state || 'Senza stato';
      const income = get('Entrate');
      const outflow = get('Uscite');
      if (isBlank(income) === isBlank(outflow))
        throw new Error('Serve un importo in Entrate oppure in Uscite.');
      const amount = required(
        cellAmount(isBlank(income) ? outflow : income),
        'Importo',
      );
      if (isBlank(income) ? amount > 0 : amount < 0)
        throw new Error('Il segno non corrisponde alla colonna.');
      return {
        date: required(cellDate(get('Data_Operazione')), 'Data_Operazione'),
        description:
          text(get('Descrizione_Completa')) || text(get('Descrizione')),
        notes: '',
        amount,
      };
    },
  );
}

function intesa(rows: Cell[][]): Statement {
  const { preamble, body } = table(
    rows,
    [
      'Data',
      'Operazione',
      'Dettagli',
      'Contabilizzazione',
      'Valuta',
      'Importo',
    ],
    'Intesa Sanpaolo',
  );
  const labelled = (label: string) => {
    for (const row of preamble) {
      const cells = row.filter((cell) => !isBlank(cell));
      const index = cells.findIndex((cell) => text(cell).startsWith(label));
      if (index >= 0) return cellDate(cells[index + 1]);
    }
    return undefined;
  };
  // Le spese della carta di credito non ancora addebitate non hanno un conto:
  // sul conto arriveranno insieme, con l'addebito mensile della carta.
  const accounts = new Set(
    body
      .map(({ get }) => text(get('Conto o carta')))
      .filter((name) => name.length > 1),
  );
  if (accounts.size > 1)
    throw new Error(
      'Il file contiene più conti: esporta la lista operazioni di un conto alla volta.',
    );
  return collect(
    {
      bank: 'Intesa Sanpaolo',
      rows: [],
      skipped: {},
      ...validRange(
        labelled('Data inizio periodo'),
        labelled('Data fine periodo'),
      ),
    },
    body,
    (get) => {
      // In fondo al foglio ci sono righe vuote o con soli trattini.
      if (['', '-'].includes(text(get('Importo')))) return null;
      if (text(get('Contabilizzazione')).toUpperCase() !== 'SI')
        return 'Non contabilizzato';
      if (text(get('Valuta')) !== 'EUR') return 'Valuta diversa da EUR';
      if (accounts.size && text(get('Conto o carta')).length <= 1)
        return 'Carta di credito non ancora addebitata';
      return {
        date: required(cellDate(get('Data')), 'Data'),
        description: text(get('Operazione')) || text(get('Dettagli')),
        notes: text(get('Dettagli')),
        amount: required(cellAmount(get('Importo')), 'Importo'),
      };
    },
  );
}

function revolut(rows: string[][], fileName: string): Statement {
  const { body } = table(
    rows,
    [
      'Data di completamento',
      'Descrizione',
      'Importo',
      'Costo',
      'Valuta',
      'State',
    ],
    'Revolut',
  );
  const name =
    /account-statement_(\d{4})-(\d{2})-(\d{2})_(\d{4})-(\d{2})-(\d{2})/.exec(
      fileName,
    );
  const part = (index: number) =>
    name
      ? isoDate(
          Number(name[index]),
          Number(name[index + 1]),
          Number(name[index + 2]),
        )
      : undefined;
  return collect(
    {
      bank: 'Revolut',
      rows: [],
      skipped: {},
      ...validRange(part(1), part(4)),
    },
    body,
    (get) => {
      const state = text(get('State'));
      if (state !== 'COMPLETATO') return state || 'Senza stato';
      if (text(get('Valuta')) !== 'EUR') return 'Valuta diversa da EUR';
      const moment =
        /^(\d{4})-(\d{2})-(\d{2}) ((?:[01]\d|2[0-3]):[0-5]\d):[0-5]\d$/.exec(
          text(get('Data di completamento')),
        );
      return {
        date: required(
          moment
            ? isoDate(Number(moment[1]), Number(moment[2]), Number(moment[3]))
            : undefined,
          'Data di completamento',
        ),
        time: moment![4]!,
        description: text(get('Descrizione')),
        notes: '',
        // La commissione è un'uscita in più sullo stesso movimento.
        amount:
          required(cellAmount(get('Importo')), 'Importo') -
          required(cellAmount(get('Costo')), 'Costo'),
      };
    },
  );
}

/** Riconosce la banca dal nome del foglio. */
export function parseWorkbook(sheets: Sheet[]): Statement {
  for (const { name, rows } of sheets) {
    if (name.trim() === 'Movimenti') return fineco(rows);
    if (name.trim() === 'Lista Operazione') return intesa(rows);
  }
  throw new Error(
    'File Excel non riconosciuto: sono supportati gli estratti Fineco e Intesa Sanpaolo.',
  );
}

export const isRevolutCsv = (content: string): boolean =>
  content.slice(0, 400).split(/\r?\n/)[0]!.includes('Data di completamento');

export const parseRevolutCsv = (content: string, fileName: string): Statement =>
  revolut(parseCsv(content, ','), fileName);
