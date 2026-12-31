import type ExcelJS from 'exceljs';
import type { Cell, Sheet } from '@domain/statements';

function plain(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return String(value);
  if (typeof value !== 'object' || value instanceof Date) return value;
  if ('richText' in value)
    return value.richText.map((part) => part.text).join('');
  if ('result' in value) return plain(value.result ?? null);
  if ('text' in value) return plain(value.text);
  return null;
}

/** ExcelJS è pesante: si scarica solo quando si importa un file Excel. */
export async function readWorkbook(data: ArrayBuffer): Promise<Sheet[]> {
  const { default: Excel } = await import('exceljs');
  const book = new Excel.Workbook();
  try {
    await book.xlsx.load(data);
  } catch (cause) {
    throw new Error('Il file Excel non si apre: scaricalo di nuovo.', {
      cause,
    });
  }
  return book.worksheets.map((sheet) => {
    const rows: Cell[][] = [];
    for (let line = 1; line <= sheet.rowCount; line++) {
      const row = sheet.getRow(line);
      rows.push(
        Array.from({ length: sheet.columnCount }, (_, index) =>
          plain(row.getCell(index + 1).value),
        ),
      );
    }
    return { name: sheet.name, rows };
  });
}
