import { parseEuro } from '@domain/money';
import { dateIt } from './format';

/** I motivi per cui il browser rifiuta un campo (da `ValidityState`). */
export interface FieldState {
  type: string;
  inputMode: string;
  min: string;
  max: string;
  /** Il messaggio scritto da Cash per quel campo, se c'è. */
  message: string;
  validity: {
    customError: boolean;
    valueMissing: boolean;
    badInput: boolean;
    typeMismatch: boolean;
    rangeUnderflow: boolean;
    rangeOverflow: boolean;
  };
}

export const AMOUNT_PROBLEM =
  'Scrivi un importo maggiore di zero, per esempio 12,50.';

/** Cosa non va in un importo che deve essere maggiore di zero. */
export const amountProblem = (text: string): string | undefined =>
  (parseEuro(text) ?? 0) > 0 ? undefined : AMOUNT_PROBLEM;

export const descriptionProblem = (
  text: string,
  example = 'Spesa',
): string | undefined =>
  text.trim() ? undefined : `Scrivi una descrizione, per esempio ${example}.`;

/** Cosa c'è da correggere in un campo, al posto del fumetto del browser. */
export function fieldProblem({
  type,
  inputMode,
  min,
  max,
  message,
  validity,
}: FieldState): string {
  const date = type === 'date';
  if (validity.customError) return message;
  if (validity.badInput) return date ? 'Completa la data.' : 'Non è valido.';
  if (validity.valueMissing) {
    if (date) return 'Scegli una data.';
    if (type === 'email')
      return 'Scrivi un indirizzo email, per esempio nome@example.com.';
    return inputMode === 'decimal'
      ? 'Scrivi un importo, per esempio 12,50.'
      : 'Compila questo campo.';
  }
  if (validity.typeMismatch && type === 'email')
    return 'Controlla l’indirizzo: deve essere come nome@example.com.';
  if (validity.rangeUnderflow && date)
    return `La data non può essere prima del ${dateIt(min)}.`;
  if (validity.rangeOverflow && date)
    return `La data non può essere dopo il ${dateIt(max)}.`;
  return 'Controlla questo campo.';
}
