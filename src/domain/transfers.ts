/** Movimenti che possono essere i due lati dello stesso spostamento di denaro. */
export interface Movable {
  id: string;
  accountId: string;
  date: string;
  amount: number;
  text: string;
  /** Appena letto: le coppie già viste, e magari separate a mano, non tornano. */
  fresh: boolean;
}

const MOVE =
  /\b(bonifico|giroconto|girofondi|trasferimento (?:di )?(?:denaro|fondi)|bancomat pay|ricarica)\b/i;
const FEE = /^(?:costo|comm)/i;
const PURCHASE = /\bpagamento bancomat pay\b/i;
const DAY = 86_400_000;
const codes = (text: string) =>
  new Set(text.toUpperCase().match(/[A-Z\d]{12,}/g) ?? []);

/**
 * Riconosce i trasferimenti fra conti della famiglia: importo opposto, conti
 * diversi e al massimo tre giorni di distanza. Decide un codice in comune o, se
 * manca, il fatto che la coppia sia l'unica possibile. Nel dubbio non unisce.
 */
export function pairTransfers(rows: Movable[]): [string, string][] {
  const usable = rows.filter(
    ({ text }) => MOVE.test(text) && !FEE.test(text) && !PURCHASE.test(text),
  );
  const incoming = usable.filter((row) => row.amount > 0);
  const candidates = usable
    .filter((row) => row.amount < 0)
    .flatMap((out) =>
      incoming
        .filter(
          (into) =>
            into.amount === -out.amount &&
            into.accountId !== out.accountId &&
            Math.abs(Date.parse(into.date) - Date.parse(out.date)) <= 3 * DAY,
        )
        .map((into) => {
          const known = codes(into.text);
          return {
            out,
            into,
            code: [...codes(out.text)].some((item) => known.has(item)),
          };
        }),
    );
  const used = new Set<string>();
  const pairs: [string, string][] = [];
  for (const byCode of [true, false]) {
    const open = candidates.filter(
      ({ out, into, code }) =>
        (code || !byCode) && !used.has(out.id) && !used.has(into.id),
    );
    for (const { out, into } of open) {
      const only =
        open.filter((item) => item.out === out || item.into === into).length ===
        1;
      if (!only) continue;
      used.add(out.id).add(into.id);
      if (out.fresh || into.fresh) pairs.push([out.id, into.id]);
    }
  }
  return pairs;
}
