/** Ciò che si vede di un controllo: quanto basta per sapere se è cambiato. */
export interface Control {
  type: string;
  value: string;
  checked: boolean;
}

/** Lo stato di un modulo in una riga, da confrontare con quello di partenza. */
export const formPrint = (controls: Control[]): string =>
  JSON.stringify(
    controls.map(({ type, value, checked }) => [
      type,
      // Il valore di una spunta non cambia: conta se è accesa.
      type === 'radio' || type === 'checkbox' ? checked : value,
    ]),
  );

/**
 * Sa se una persona ha cambiato qualcosa in un modulo. Non basta guardare i
 * valori: certi moduli si completano da soli mentre sono aperti. Il punto di
 * partenza è quello subito prima della prima modifica.
 */
export function unsavedTracker() {
  let start: string | undefined;
  let touched = false;
  return {
    /** Sta per succedere qualcosa: il modulo è ancora com'era. */
    before(print: string) {
      if (!touched) start = print;
    },
    /** La persona ha scritto, scelto o premuto qualcosa. */
    touch() {
      touched = true;
    },
    /** Vero se chiudendo si perde qualcosa. Rimettere tutto com'era non conta. */
    unsaved: (print: string) => touched && print !== start,
  };
}
