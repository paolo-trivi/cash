import { NET_TAX, NEW_HEALTH, type TaxRow, type TaxSheet } from './tax-refunds';

/** Un testo del PDF: `x` e `y` in punti dall'angolo in alto a sinistra. */
export interface PageText {
  text: string;
  x: number;
  y: number;
  width: number;
}

/**
 * Dove sta ogni casella nel modello ufficiale, in punti. Il modello 730 è lo
 * stesso per tutti i programmi, perciò basta la posizione: [da, a].
 */
type Cell = [number, number];
interface Line {
  /** La posizione dell'etichetta stampata, per esempio «E41». */
  x: number;
  y: number;
  /** Quanto si estende il rigo sopra la base dell'etichetta. */
  above?: number;
  below?: number;
  cells: Partial<Record<keyof Omit<TaxRow, 'line'>, Cell>>[];
}
const SECTION_3A = {
  year: [45, 86],
  kind: [87, 107],
  rateCode: [382, 405],
  installment: [411, 434],
  option: [439, 460],
  spent: [466, 540],
} satisfies Line['cells'][number];
const SECTION_4 = {
  kind: [62, 106],
  year: [121, 166],
  rateCode: [288, 309],
  installment: [319, 363],
  option: [371, 393],
  spent: [401, 506],
} satisfies Line['cells'][number];
const SHORT = { above: 9, below: 10 };
const LINES: Record<string, Line> = {
  E4: {
    x: 28.7,
    y: 138.9,
    ...SHORT,
    cells: [{ installment: [200, 219], spent: [226, 301] }],
  },
  E5: {
    x: 28.7,
    y: 162.9,
    ...SHORT,
    cells: [{ installment: [200, 219], spent: [226, 301] }],
  },
  E6: {
    x: 299.2,
    y: 67.1,
    ...SHORT,
    cells: [{ installment: [458, 480], spent: [495, 571] }],
  },
  E41: { x: 28.9, y: 450.4, cells: [SECTION_3A] },
  E42: { x: 28.9, y: 474.4, cells: [SECTION_3A] },
  E43: { x: 28.9, y: 498.3, cells: [SECTION_3A] },
  E56: {
    x: 28.7,
    y: 630.6,
    cells: [
      {
        kind: [84, 112],
        year: [114, 155],
        spent: [156, 230],
        rateCode: [232, 252],
        installment: [254, 280],
        option: [281, 301],
      },
    ],
  },
  E57: {
    x: 302.4,
    y: 630.6,
    cells: [
      { installment: [366, 391], spent: [392, 467] },
      { installment: [469, 494], spent: [497, 571] },
    ],
  },
  E59: {
    x: 316.7,
    y: 654.6,
    cells: [{ installment: [457, 484], spent: [493, 571] }],
  },
  E61: { x: 28.9, y: 701.9, cells: [SECTION_4] },
  E62: { x: 28.9, y: 726, cells: [SECTION_4] },
};
/** La base dei numeri sta poco sotto l'etichetta, quella delle note sopra. */
const ABOVE = 2;
const BELOW = 13;

/** Le parole di un testo, ciascuna alla sua posizione approssimativa. */
const words = (items: PageText[]): PageText[] =>
  items.flatMap((item) =>
    [...item.text.matchAll(/\S+/g)].map((match) => {
      const unit = item.width / item.text.length;
      return {
        text: match[0],
        x: item.x + match.index * unit,
        y: item.y,
        width: match[0].length * unit,
      };
    }),
  );

const inside = (
  items: PageText[],
  [from, to]: Cell,
  top: number,
  end: number,
) =>
  items
    .filter((item) => {
      const middle = item.x + item.width / 2;
      return middle >= from && middle <= to && item.y >= top && item.y <= end;
    })
    .sort((a, b) => a.x - b.x);

/** Un numero intero, anche scritto una cifra per casella; senza centesimi. */
function wholeNumber(items: PageText[]): number | undefined {
  const text = items
    .map((item) => item.text)
    .filter((word) => /^[\d.,]+$/.test(word))
    .join('');
  const digits = text.replace(/,\d\d(,\d\d)?$/, '').replace(/[.,]/g, '');
  return /^\d{1,9}$/.test(digits) ? Number(digits) : undefined;
}

/** Porta le coordinate della pagina a quelle del modello, se è il Quadro E. */
function align(items: PageText[]) {
  const label = (name: string) => {
    const expected = LINES[name]!;
    return items
      .filter((item) => item.text.trim() === name)
      .sort(
        (a, b) =>
          Math.hypot(a.x - expected.x, a.y - expected.y) -
          Math.hypot(b.x - expected.x, b.y - expected.y),
      )[0];
  };
  const [left, right, low] = [label('E4'), label('E6'), label('E62')];
  if (!left || !right || !low) return undefined;
  const scaleX = (right.x - left.x) / (LINES.E6!.x - LINES.E4!.x);
  const scaleY = (low.y - right.y) / (LINES.E62!.y - LINES.E6!.y);
  if (!(scaleX > 0.5 && scaleX < 2 && scaleY > 0.5 && scaleY < 2))
    return undefined;
  const moved = items.map((item) => ({
    ...item,
    x: LINES.E4!.x + (item.x - left.x) / scaleX,
    y: LINES.E6!.y + (item.y - right.y) / scaleY,
    width: item.width / scaleX,
  }));
  // Un modello con i righi spostati si leggerebbe male: meglio fermarsi.
  const same = Object.entries(LINES).every(([name, { x, y }]) =>
    moved.some(
      (item) =>
        item.text.trim() === name &&
        Math.abs(item.x - x) < 4 &&
        Math.abs(item.y - y) < 4,
    ),
  );
  return same ? moved : undefined;
}

function readLines(items: PageText[]): TaxRow[] {
  const tokens = words(items);
  const rows: TaxRow[] = [];
  for (const [line, { y, above, below, cells }] of Object.entries(LINES))
    for (const columns of cells) {
      const row: TaxRow = { line };
      for (const [name, cell] of Object.entries(columns) as [
        keyof Omit<TaxRow, 'line'>,
        Cell,
      ][]) {
        const found = inside(
          tokens,
          cell,
          y - (above ?? ABOVE),
          y + (below ?? BELOW),
        );
        // I centesimi stampati nel modello non sono una risposta.
        const typed = found.filter((item) => !/^,?00?$|^,$/.test(item.text));
        if (name === 'option') row.option = typed.length > 0 || undefined;
        else row[name] = wholeNumber(typed.length ? found : []);
      }
      if (row.spent || row.year || row.installment) rows.push(row);
    }
  // E4 ed E5 senza il numero di rata sono detratti tutti quest'anno.
  return rows.filter(
    ({ line, installment }) => !/^E[45]$/.test(line) || installment,
  );
}

const TAX_CODE = /^[A-Z]{6}\d\d[A-Z]\d\d[A-Z]\d{3}[A-Z]$/;
function taxCodeOf(items: PageText[]): string | null {
  const top = words(items)
    .filter((item) => item.y < 60)
    .sort((a, b) => Math.round(a.y) - Math.round(b.y) || a.x - b.x);
  const whole = top.find((item) => TAX_CODE.test(item.text));
  if (whole) return whole.text;
  // Scritto una lettera per casella.
  const line = top.map((item) => item.text).join('');
  return /[A-Z]{6}\d\d[A-Z]\d\d[A-Z]\d{3}[A-Z]/.exec(line)?.[0] ?? null;
}

/** I righi del 730-3 che servono, riconosciuti dal testo stampato. */
const SUMMARY_LABELS: [number, RegExp][] = [
  [29, /^detrazione .*recupero del patrimonio edilizio/i],
  [30, /^detrazione .*arredo immobili ristrutturati/i],
  [31, /^detrazione .*risparmio energetico/i],
  [33, /^detrazione iva .*classe energetica/i],
  [40, /^detrazione .*pace contributiva/i],
  [NET_TAX, /^imposta netta$/i],
  [NEW_HEALTH, /spese sanitarie rateizzate nella presente dichiarazione/i],
];
/** Le colonne degli importi: dichiarante e coniuge. */
const COLUMNS: Cell[] = [
  [330, 412],
  [414, 490],
];
const REFUND = /^importo che sara.? rimborsato dal/i;
const REFUND_COLUMN: Cell = [478, 570];

/** Aggiunge ai fogli ciò che c'è nel prospetto 730-3 di una pagina. */
function readSummary(items: PageText[], sheets: TaxSheet[]): void {
  const tokens = words(items);
  for (const [line, label] of SUMMARY_LABELS) {
    const at = items.find((item) => label.test(item.text.trim()));
    if (!at) continue;
    sheets.forEach((sheet, index) => {
      // Un importo che manca vale zero: il rigo è stampato comunque.
      sheet.summary[line] ??=
        wholeNumber(inside(tokens, COLUMNS[index]!, at.y - 4, at.y + 4)) ?? 0;
    });
  }
  // I righi uguali più in basso riguardano il 730 integrativo.
  const refunds = items
    .filter((item) => REFUND.test(item.text.trim()) && item.y < 240)
    .map((at) =>
      wholeNumber(inside(tokens, REFUND_COLUMN, at.y - 3, at.y + 15)),
    )
    .filter((value) => value !== undefined);
  if (refunds.length && sheets[0]!.refund === null)
    sheets[0]!.refund = refunds.reduce((sum, value) => sum + value, 0);
}

function findTaxYear(pages: PageText[][]): number | null {
  const first = (pattern: RegExp) => {
    for (const items of pages)
      for (const { text } of items) {
        const match = pattern.exec(text);
        if (match) return Number(match[1]);
      }
    return undefined;
  };
  const filed = first(/\b730(?:-3)?\/(20\d\d)\b/);
  return first(/\bredditi (20\d\d)\b/i) ?? (filed ? filed - 1 : null);
}

/**
 * Legge il 730 dal testo del PDF: un foglio per persona, prima il dichiarante.
 * Nessun foglio se non c'è il Quadro E del modello ufficiale.
 */
export function readTaxForm(pages: PageText[][]): TaxSheet[] {
  const sheets: TaxSheet[] = [];
  const taxYear = findTaxYear(pages);
  for (const items of pages) {
    const aligned = align(items);
    if (!aligned) continue;
    const taxCode = taxCodeOf(aligned);
    // Più moduli della stessa persona si sommano.
    let sheet = sheets.find(
      (item) => taxCode === null || item.taxCode === taxCode,
    );
    if (!sheet) {
      sheet = { taxYear, taxCode, rows: [], summary: {}, refund: null };
      sheets.push(sheet);
    }
    sheet.rows.push(...readLines(aligned));
  }
  // Il modello prevede due persone: altri fogli non avrebbero un riepilogo.
  const people = sheets.slice(0, 2);
  if (people.length) for (const items of pages) readSummary(items, people);
  return people;
}
