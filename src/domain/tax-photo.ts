import {
  NET_TAX,
  NEW_HEALTH,
  SUMMARY_LINES,
  type TaxRow,
  type TaxSheet,
} from './tax-refunds';

/** Sotto questa sicurezza una casella resta vuota: si compila a mano. */
const SURE = 0.85;
/** Il codice della percentuale si confonde con il numero della colonna. */
const VERY_SURE = 0.9;

const COLUMN =
  'Il numerino stampato in piccolo nella casella è il numero della colonna, non il valore.';
const EMPTY = 'null se la casella è vuota.';
const AMOUNT =
  'In euro interi, senza i centesimi: 1.234 significa milleduecentotrentaquattro.';
const whole = (instructions: string) =>
  ({ type: 'number', decimals: 0, instructions }) as const;

const CELLS: Record<string, string[]> = {};
const FIELDS: Record<string, ReturnType<typeof whole>> = {
  tax_year: whole(
    'Anno dei redditi del modello 730, scritto come «Redditi 2025». null se non è scritto.',
  ),
};
function line(
  name: string,
  cells: Partial<
    Record<'year' | 'kind' | 'rateCode' | 'installment' | 'spent', string>
  >,
) {
  CELLS[name] = Object.keys(cells);
  for (const [cell, label] of Object.entries(cells))
    FIELDS[`${name}_${cell}`] = whole(
      `Quadro E, rigo ${name.replace('b', '')}, casella «${label}». ${cell === 'spent' ? AMOUNT : COLUMN} ${EMPTY}`,
    );
}
for (const name of ['E41', 'E42', 'E43'])
  line(name, {
    year: 'Anno',
    kind: 'Tipologia',
    rateCode: 'Percentuale',
    installment: 'Numero rata',
    spent: 'Importo spesa',
  });
for (const name of ['E61', 'E62'])
  line(name, {
    kind: 'Tipo intervento',
    year: 'Anno',
    rateCode: 'Percentuale',
    installment: 'Numero rata',
    spent: 'Importo spesa',
  });
line('E57', { installment: 'N. rata', spent: 'Spesa arredo immobile' });
line('E57b', {
  installment: 'N. rata, seconda coppia di caselle',
  spent: 'Spesa arredo immobile, seconda coppia di caselle',
});
line('E59', { installment: 'N. rata', spent: 'Importo IVA pagata' });
line('E6', {
  installment: 'Numero rata',
  spent: 'Spese sanitarie rateizzate in precedenza',
});

const SUMMARY: Record<number, string> = {
  29: 'Detrazione spese per interventi di recupero del patrimonio edilizio',
  30: 'Detrazione spese arredo immobili ristrutturati',
  31: 'Detrazione spese per interventi di risparmio energetico',
  33: 'Detrazione IVA per acquisto abitazione classe energetica A o B',
  40: 'Detrazione per pace contributiva e colonnine di ricarica',
  [NET_TAX]: 'Imposta netta',
  [NEW_HEALTH]:
    'Totale spese sanitarie rateizzate nella presente dichiarazione',
};
for (const [number, label] of Object.entries(SUMMARY))
  FIELDS[`s${number}`] = whole(
    `Prospetto 730-3, rigo ${number} «${label}», colonna 1 dichiarante. ${AMOUNT} ${EMPTY}`,
  );
FIELDS.refund = whole(
  `Prospetto 730-3, «Importo che sarà rimborsato» dal datore di lavoro o dall’Agenzia delle Entrate. ${AMOUNT} ${EMPTY}`,
);
/** I campi chiesti al modello per ogni foto; risponde `null` se non c'è. */
export const TAX_FIELDS = FIELDS;

export type TaxAnswers = Partial<
  Record<string, { value?: unknown; confidence?: number } | undefined>
>;

/** Unisce le letture delle foto: per ogni casella vale la più sicura. */
export function readTaxPhotos(photos: TaxAnswers[]): TaxSheet {
  const read = (field: string): number | undefined => {
    const [best] = photos
      .map((answers) => answers[field])
      .filter(
        (answer) =>
          Number.isInteger(answer?.value) &&
          (answer!.value as number) >= 0 &&
          (answer!.confidence ?? 0) >=
            (field.endsWith('rateCode') ? VERY_SURE : SURE),
      )
      .sort((a, b) => b!.confidence! - a!.confidence!);
    return best?.value as number | undefined;
  };
  const rows: TaxRow[] = [];
  for (const [name, cells] of Object.entries(CELLS)) {
    const row: TaxRow = { line: name.replace('b', '') };
    for (const cell of cells)
      row[cell as 'year'] = read(`${name}_${cell}`) || undefined;
    if (row.spent || row.year) rows.push(row);
  }
  const summary: TaxSheet['summary'] = {};
  for (const key of [...SUMMARY_LINES, NET_TAX, NEW_HEALTH]) {
    const value = read(`s${key}`);
    if (value !== undefined) summary[key] = value;
  }
  const taxYear = read('tax_year');
  return {
    taxYear: taxYear && taxYear > 2000 && taxYear < 2100 ? taxYear : null,
    taxCode: null,
    rows,
    summary,
    refund: read('refund') ?? null,
  };
}
