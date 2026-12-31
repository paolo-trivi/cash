import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  isRevolutCsv,
  parseRevolutCsv,
  parseWorkbook,
} from '../src/domain/statements';
import { readWorkbook } from '../src/client/lib/xlsx';

// Estratti inventati con la struttura di quelli veri.
const day = (text: string) => new Date(`${text}T00:00:00Z`);

async function workbook(
  name: string,
  header: number,
  rows: ExcelJS.CellValue[][],
  preamble: Record<string, ExcelJS.CellValue>,
) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(name);
  for (const [cell, value] of Object.entries(preamble))
    sheet.getCell(cell).value = value;
  rows.forEach((values, index) => {
    sheet.getRow(header + index).values = values as ExcelJS.CellValue[];
  });
  return readWorkbook(
    (await book.xlsx.writeBuffer()) as unknown as ArrayBuffer,
  );
}

const finecoHeader = [
  'Data_Operazione',
  'Data_Valuta',
  'Entrate',
  'Uscite',
  'Descrizione',
  'Descrizione_Completa',
  'Stato',
];
const intesaHeader = [
  'Data',
  'Operazione',
  'Dettagli',
  'Conto o carta',
  'Contabilizzazione',
  'Categoria ',
  'Valuta',
  'Importo',
];

describe('Fineco', () => {
  it('legge i contabilizzati, il periodo e conta quelli in attesa', async () => {
    const statement = parseWorkbook(
      await workbook(
        'Movimenti',
        13,
        [
          finecoHeader,
          [
            '-',
            day('2025-02-10'),
            null,
            -12.5,
            'Carta',
            'IN ATTESA',
            'Autorizzato',
          ],
          [
            day('2025-02-10'),
            day('2025-02-08'),
            null,
            -18.2,
            'Carta',
            'NEGOZIO  DEMO',
            'Contabilizzato',
          ],
          [
            day('2025-02-05'),
            day('2025-02-05'),
            1200,
            null,
            'Bonifico',
            null,
            'Contabilizzato',
          ],
        ],
        { A3: 'Periodo Dal: 01/02/2025 Al: 10/02/2025' },
      ),
    );
    expect(statement).toEqual({
      bank: 'Fineco',
      period: { from: '2025-02-01', to: '2025-02-10' },
      skipped: { Autorizzato: 1 },
      rows: [
        {
          date: '2025-02-10',
          description: 'NEGOZIO DEMO',
          notes: '',
          amount: -1820,
        },
        {
          date: '2025-02-05',
          description: 'Bonifico',
          notes: '',
          amount: 120000,
        },
      ],
    });
  });

  it('annulla tutto e indica la riga se un importo ha il segno sbagliato', async () => {
    const sheets = await workbook(
      'Movimenti',
      5,
      [
        finecoHeader,
        [day('2025-02-10'), null, null, 18.2, 'Carta', null, 'Contabilizzato'],
      ],
      {},
    );
    expect(() => parseWorkbook(sheets)).toThrow(/^Riga 6: Il segno/);
  });
});

describe('Intesa Sanpaolo', () => {
  const build = (rows: ExcelJS.CellValue[][]) =>
    workbook('Lista Operazione', 18, [intesaHeader, ...rows], {
      A16: 'Data inizio periodo:',
      C16: '01/03/2026',
      A17: 'Data fine periodo:',
      C17: '31/03/2026',
    });

  it('legge date Excel, dettagli e periodo e ignora le righe di coda', async () => {
    const statement = parseWorkbook(
      await build([
        [
          day('2026-03-10'),
          'Negozio Demo',
          'PAGAMENTO POS DEMO',
          'Conto 1',
          'SI',
          'Altro',
          'EUR',
          -10.1,
        ],
        // 46092 è il 11 marzo 2026.
        [
          46092,
          'Stipendio Demo',
          'BONIFICO DEMO',
          'Conto 1',
          'SI',
          'Altro',
          'EUR',
          1500,
        ],
        [
          day('2026-03-12'),
          'Attesa Demo',
          'POS',
          'Conto 1',
          'NO',
          'Altro',
          'EUR',
          -5,
        ],
        // Spesa della carta di credito: la conterà l'addebito mensile.
        [
          day('2026-03-13'),
          'Carta Demo',
          'CARTA',
          '',
          'SI',
          'Altro',
          'EUR',
          -7,
        ],
        ['-', '-', '-', '-', '-', '-', '-', '-'],
        [],
      ]),
    );
    expect(statement).toMatchObject({
      bank: 'Intesa Sanpaolo',
      period: { from: '2026-03-01', to: '2026-03-31' },
      skipped: {
        'Non contabilizzato': 1,
        'Carta di credito non ancora addebitata': 1,
      },
      rows: [
        {
          date: '2026-03-10',
          description: 'Negozio Demo',
          notes: 'PAGAMENTO POS DEMO',
          amount: -1010,
        },
        { date: '2026-03-11', description: 'Stipendio Demo', amount: 150000 },
      ],
    });
  });

  it('rifiuta un file con più conti', async () => {
    const row = (account: string) => [
      day('2026-03-10'),
      'A',
      'B',
      account,
      'SI',
      '',
      'EUR',
      -1,
    ];
    const sheets = await build([row('Conto 1'), row('Conto 2')]);
    expect(() => parseWorkbook(sheets)).toThrow('più conti');
  });
});

describe('Revolut', () => {
  const header =
    'Tipo,Prodotto,Data di inizio,Data di completamento,Descrizione,Importo,Costo,Valuta,State,Saldo';
  const csv = [
    header,
    'Pagamento,Attuale,2025-03-01 10:00:00,2025-03-02 11:22:59,"Bar ""Demo"", centro",-3.50,0.10,EUR,COMPLETATO,10',
    'Pagamento,Attuale,2025-03-01 10:00:00,,Annullato,-3.50,0.00,EUR,RIPRISTINATO,',
    'Cambio,Attuale,2025-03-01 10:00:00,2025-03-02 11:22:59,Dollari,-3.50,0.00,USD,COMPLETATO,',
  ].join('\r\n');

  it('somma la commissione e prende il periodo dal nome del file', () => {
    expect(isRevolutCsv(csv)).toBe(true);
    expect(
      parseRevolutCsv(
        csv,
        'account-statement_2025-03-01_2025-03-31_it-it_demo.csv',
      ),
    ).toEqual({
      bank: 'Revolut',
      period: { from: '2025-03-01', to: '2025-03-31' },
      skipped: { RIPRISTINATO: 1, 'Valuta diversa da EUR': 1 },
      rows: [
        {
          date: '2025-03-02',
          time: '11:22',
          description: 'Bar "Demo", centro',
          notes: '',
          amount: -360,
        },
      ],
    });
  });
});

it('rifiuta un file Excel di altro tipo', () => {
  expect(() => parseWorkbook([{ name: 'Foglio1', rows: [] }])).toThrow(
    'non riconosciuto',
  );
});
