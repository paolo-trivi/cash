import type { PageText } from '@domain/tax-form';

/** Più di così non è una dichiarazione. */
const MAX_PAGES = 120;

/**
 * Il testo di un PDF, pagina per pagina, letto sul dispositivo: il file non
 * parte. Il lettore è pesante e si scarica solo quando serve.
 */
export async function readPdf(data: ArrayBuffer): Promise<PageText[][]> {
  const [pdf, { default: worker }] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.mjs?url'),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker;
  const task = pdf.getDocument({
    data,
    verbosity: pdf.VerbosityLevel.ERRORS,
    // Serve solo il testo: niente caratteri, che la pagina non può caricare.
    disableFontFace: true,
  });
  try {
    const document = await task.promise;
    const pages: PageText[][] = [];
    for (let n = 1; n <= Math.min(document.numPages, MAX_PAGES); n++) {
      const page = await document.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      pages.push(
        items.flatMap((item) => {
          if (!('str' in item) || !item.str.trim()) return [];
          const [x, y] = viewport.convertToViewportPoint(
            item.transform[4],
            item.transform[5],
          ) as [number, number];
          return [{ text: item.str, x, y, width: item.width }];
        }),
      );
      page.cleanup();
    }
    return pages;
  } catch (cause) {
    throw new Error(
      (cause as Error).name === 'PasswordException'
        ? 'Il PDF è protetto da una password: salvane una copia senza.'
        : 'Il PDF non si apre: scaricalo di nuovo.',
      { cause },
    );
  } finally {
    await task.destroy();
  }
}
