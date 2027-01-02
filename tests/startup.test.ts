import { describe, expect, it } from 'vitest';
import { LOADING_MS, SLOW_MS, startupError } from '../src/client/lib/startup';
import { lateMessage, OFFLINE_MESSAGE } from '../src/client/lib/timeouts';

describe('errori all’apertura', () => {
  const TITLE = 'Cash non riesce a caricare i dati';

  it('dice che cosa fare per ogni guasto, senza testo tecnico', () => {
    const cases: [message: string, hint: RegExp][] = [
      [OFFLINE_MESSAGE, /manchi la connessione.*Wi-Fi/],
      [lateMessage('GET'), /non è arrivata in tempo/],
      [lateMessage('GET', true), /a metà/],
    ];
    for (const [message, hint] of cases) {
      const shown = startupError(message);
      expect(shown.title).toBe(TITLE);
      expect(shown.hint).toMatch(hint);
      expect(shown.detail).toBeUndefined();
    }
  });
  it('tiene il testo del server da parte, con il suo codice', () => {
    const shown = startupError('boom', 500);
    expect(shown.title).toBe(TITLE);
    expect(shown.hint).toContain('Il problema è di Cash');
    expect(shown.hint).not.toContain('boom');
    expect(shown.detail).toBe('Errore 500: boom');
    expect(startupError('Dati non validi.', 400).hint).not.toContain(
      'Il problema è di Cash',
    );
    expect(startupError('undefined is not a function').detail).toBe(
      'undefined is not a function',
    );
  });
  it('a chi non può entrare ripete la spiegazione di Cash', () => {
    expect(startupError('Cash non conosce nonna@example.com.', 403)).toEqual({
      title: 'Non puoi entrare in Cash',
      hint: 'Cash non conosce nonna@example.com.',
    });
    expect(startupError('Accesso scaduto', 401).title).toBe(
      'Devi entrare di nuovo',
    );
  });
  it('avvisa prima che la richiesta si arrenda', () => {
    expect(LOADING_MS).toBeLessThan(SLOW_MS);
    expect(SLOW_MS).toBeLessThan(30_000);
  });
});
