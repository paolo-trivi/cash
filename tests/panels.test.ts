import { describe, expect, it } from 'vitest';
import {
  closesOnRelease,
  dragOffset,
  dragSpeed,
  type Point,
} from '../src/client/lib/drag';
import {
  amountProblem,
  descriptionProblem,
  fieldProblem,
  type FieldState,
} from '../src/client/lib/fields';
import { formPrint, unsavedTracker } from '../src/client/lib/unsaved';

const text = (value: string) => ({ type: 'text', value, checked: false });

describe('uscire senza salvare', () => {
  it('chiede solo se una persona ha cambiato qualcosa', () => {
    const form = unsavedTracker();
    form.before(formPrint([text('')]));
    expect(form.unsaved(formPrint([text('')]))).toBe(false);
    form.touch();
    expect(form.unsaved(formPrint([text('Spesa')]))).toBe(true);
    // Rimesso com'era: non si perde nulla.
    expect(form.unsaved(formPrint([text('')]))).toBe(false);
  });

  it('non conta ciò che il modulo riempie da solo', () => {
    const form = unsavedTracker();
    form.before(formPrint([text('')]));
    // L'elenco delle banche arriva a modulo aperto, senza che si tocchi nulla.
    const filled = formPrint([text('Banca')]);
    expect(form.unsaved(filled)).toBe(false);
    form.before(filled);
    form.touch();
    expect(form.unsaved(filled)).toBe(false);
    expect(form.unsaved(formPrint([text('Altra banca')]))).toBe(true);
  });

  it('il punto di partenza non si sposta dopo la prima modifica', () => {
    const form = unsavedTracker();
    form.before(formPrint([text('')]));
    form.touch();
    form.before(formPrint([text('Spesa')]));
    expect(form.unsaved(formPrint([text('Spesa')]))).toBe(true);
  });

  it('una spunta conta per com’è, non per il suo valore', () => {
    const box = (checked: boolean) => ({
      type: 'checkbox',
      value: 'on',
      checked,
    });
    expect(formPrint([box(true)])).not.toBe(formPrint([box(false)]));
  });
});

describe('trascinare il pannello', () => {
  const release = (offset: number, speed = 0, height = 800) =>
    closesOnRelease({ offset, height, speed });

  it('segue il dito solo verso il basso', () => {
    expect(dragOffset(50, 110)).toBe(60);
    expect(dragOffset(50, 20)).toBe(0);
  });

  it('breve torna su, lungo chiude', () => {
    expect(release(60)).toBe(false);
    expect(release(159)).toBe(false);
    expect(release(160)).toBe(true);
    // Un pannello basso si chiude con un quarto della sua altezza.
    expect(release(80, 0, 300)).toBe(true);
  });

  it('un colpo veloce chiude, un tocco che trema no', () => {
    expect(release(60, 0.9)).toBe(true);
    expect(release(10, 0.9)).toBe(false);
  });

  it('chi ci ripensa e risale lo tiene aperto', () => {
    expect(release(300, -0.5)).toBe(false);
  });

  it('la velocità è quella dell’ultimo istante', () => {
    const path: Point[] = [
      { at: 0, y: 0 },
      { at: 50, y: 200 },
      // Poi il dito si ferma e aspetta.
      { at: 400, y: 200 },
      { at: 450, y: 200 },
    ];
    expect(dragSpeed(path)).toBe(0);
    expect(dragSpeed(path.slice(0, 2))).toBe(4);
    expect(dragSpeed([{ at: 5, y: 1 }])).toBe(0);
    expect(dragSpeed([])).toBe(0);
  });
});

describe('campi da correggere', () => {
  const field = (
    wrong: Partial<FieldState['validity']>,
    rest: Partial<FieldState> = {},
  ) =>
    fieldProblem({
      type: 'text',
      inputMode: '',
      min: '',
      max: '',
      message: 'Messaggio del browser',
      ...rest,
      validity: {
        customError: false,
        valueMissing: false,
        badInput: false,
        typeMismatch: false,
        rangeUnderflow: false,
        rangeOverflow: false,
        ...wrong,
      },
    });

  it('dice cosa scrivere nel movimento', () => {
    expect(descriptionProblem('')).toBe(
      'Scrivi una descrizione, per esempio Spesa.',
    );
    expect(descriptionProblem('   ')).toBeDefined();
    expect(descriptionProblem('Spesa')).toBeUndefined();
    for (const wrong of ['', '0', '0,00', '-5', 'dodici'])
      expect(amountProblem(wrong), wrong).toBe(
        'Scrivi un importo maggiore di zero, per esempio 12,50.',
      );
    expect(amountProblem('12,50')).toBeUndefined();
  });

  it('il messaggio di Cash vince su quello generico', () => {
    expect(
      field({ customError: true, valueMissing: true }, { message: 'Di Cash' }),
    ).toBe('Di Cash');
  });

  it('non mostra mai le parole del browser', () => {
    const missing = { valueMissing: true };
    expect(field(missing)).toBe('Compila questo campo.');
    expect(field(missing, { type: 'date' })).toBe('Scegli una data.');
    expect(field(missing, { inputMode: 'decimal' })).toContain('12,50');
    expect(field(missing, { type: 'email' })).toContain('nome@example.com');
    expect(field({ typeMismatch: true }, { type: 'email' })).toContain(
      'nome@example.com',
    );
    expect(field({ badInput: true }, { type: 'date' })).toBe(
      'Completa la data.',
    );
    expect(
      field({ rangeOverflow: true }, { type: 'date', max: '2027-01-02' }),
    ).toBe('La data non può essere dopo il 2 gen 2027.');
    expect(
      field({ rangeUnderflow: true }, { type: 'date', min: '1900-01-01' }),
    ).toBe('La data non può essere prima del 1 gen 1900.');
    expect(field({})).toBe('Controlla questo campo.');
  });
});
