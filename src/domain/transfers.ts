/** Movimenti che possono essere i due lati dello stesso spostamento di denaro. */
export interface Movable {
  id: string;
  accountId: string;
  date: string;
  amount: number;
  text: string;
  /** Intestatario e IBAN del conto, se la banca li ha dati. */
  holder?: string | null;
  iban?: string | null;
}

const MOVE =
  /\b(bonifico|giroconto|girofondi|trasferimento (?:di )?(?:denaro|fondi)|bancomat pay|ricarica)\b/i;
const FEE = /^(?:costo|comm)/i;
const PURCHASE = /\bpagamento bancomat pay\b/i;
const DAY = 86_400_000;
/** Giorni fra i due lati: di più, se si sa di chi è l'altro conto. */
const KNOWN_DAYS = 7;
const GUESS_DAYS = 3;
/** Parole che dicono da sole «fra i miei conti». */
const OWN = /\b(giroconto|girofondi)\b/i;
/** Un conto, non una persona: «verso conto deposito». */
const PLACE =
  /\b(cont[oi]|deposito|libretto|carta|salvadanaio|risparmi[o]?|banca|fineco|intesa|revolut)\b/i;

/** Codici di operazione in comune; un IBAN dice solo di chi è il conto. */
const codes = (text: string) =>
  new Set(
    (text.toUpperCase().match(/[A-Z\d]{12,}/g) ?? []).filter(
      (code) => /\d/.test(code) && !/^[A-Z]{2}\d{2}[A-Z]\d{10}/.test(code),
    ),
  );
const words = (text: string) => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];

const TO = /\b(?:a favore di|verso|beneficiario:?)\s+(.+)/i;
const FROM =
  /\b(?:disposto da|ricevuto da|ordinante:?|da)\s+(?!voi\b|parte\b)(.+)/i;
const END =
  /\s*(?:\b(?:data|iban|identific|cod|mitt|benef|bic|cro|trn|causale|per)\b|[|:;]|\d{3,}).*$/i;

/** La persona a cui va, o da cui viene, il denaro. */
export function party(text: string, outgoing: boolean): string | undefined {
  const name = (outgoing ? TO : FROM).exec(text)?.[1]?.replace(END, '').trim();
  return name && words(name).length ? name : undefined;
}

/** Nome e cognome, in qualunque ordine; la banca può troncare l'ultimo. */
function sameName(text: string, holder: string): 'yes' | 'maybe' | 'no' {
  const found = words(text);
  const names = words(holder);
  const common = names.filter((name) =>
    found.some((word) => word === name || name.startsWith(word)),
  ).length;
  if (names.length > 1 && common > 1) return 'yes';
  return common ? 'maybe' : 'no';
}

/**
 * Cosa dice una riga sul proprietario dell'altro conto. Se l'intestatario non
 * si sa (un conto arrivato da file), contano i nomi della famiglia: chi nomina
 * un familiare porta una prova, chi nomina un estraneo esclude il giroconto.
 */
type Said = 'yes' | 'family' | 'maybe' | 'stranger' | 'no';
function evidence(row: Movable, other: Movable, family: string[]): Said {
  if (other.iban && row.text.replace(/\s/g, '').includes(other.iban))
    return 'yes';
  const named = party(row.text, row.amount < 0);
  if (other.holder) {
    if (named) return sameName(named, other.holder);
    // Fra due conti della stessa persona il suo nome non dice nulla.
    return row.holder !== other.holder &&
      sameName(row.text, other.holder) === 'yes'
      ? 'yes'
      : 'maybe';
  }
  if (named) {
    const known = family.map((name) => sameName(named, name));
    if (known.includes('yes')) return 'family';
    return known.includes('maybe') || PLACE.test(named) ? 'maybe' : 'stranger';
  }
  // Senza «a favore di» non si sa dove finisce il nome: conta solo quello
  // intero di un altro familiare, mai il proprio.
  const own = row.holder;
  return own &&
    family.some(
      (name) =>
        sameName(name, own) !== 'yes' && sameName(row.text, name) === 'yes',
    )
    ? 'family'
    : 'maybe';
}

/** Le coppie da unire subito e quelle da far confermare a una persona. */
export interface Pairing {
  linked: [string, string][];
  proposed: [string, string][];
}

/**
 * Riconosce i trasferimenti fra conti della famiglia: importo opposto, conti
 * diversi e date vicine. Decide un codice in comune, poi il nome o l'IBAN
 * dell'altro intestatario. Senza, unisce solo se non c'è altra possibilità e
 * almeno una riga porta una prova: la parola «giroconto» o il nome di un
 * familiare. Le coppie plausibili senza prova si propongono soltanto; se una
 * riga nomina un estraneo, nemmeno quello.
 */
export function pairTransfers(rows: Movable[], family: string[] = []): Pairing {
  const usable = rows.filter(
    ({ text }) => !FEE.test(text) && !PURCHASE.test(text),
  );
  const incoming = new Map<number, Movable[]>();
  for (const row of usable)
    if (row.amount > 0)
      incoming.set(row.amount, [...(incoming.get(row.amount) ?? []), row]);
  const candidates = usable
    .filter((row) => row.amount < 0)
    .flatMap((out) =>
      (incoming.get(-out.amount) ?? []).flatMap((into) => {
        const days =
          Math.abs(Date.parse(into.date) - Date.parse(out.date)) / DAY;
        if (into.accountId === out.accountId || days > KNOWN_DAYS) return [];
        const known = codes(into.text);
        const said = [evidence(out, into, family), evidence(into, out, family)];
        const proofs = [out, into].filter(
          (row, index) => said[index] === 'family' || OWN.test(row.text),
        ).length;
        // 0 e 1 sono certi; 2 e 3 hanno due prove o una; 4 è solo plausibile.
        const level = [...codes(out.text)].some((code) => known.has(code))
          ? 0
          : said.includes('no')
            ? undefined
            : said.includes('stranger')
              ? // Un soprannome in Famiglia può far sembrare estraneo chi non lo è.
                said.includes('yes')
                ? 4
                : undefined
              : said.includes('yes')
                ? 1
                : days <= GUESS_DAYS &&
                    MOVE.test(out.text) &&
                    MOVE.test(into.text)
                  ? 4 - proofs
                  : undefined;
        return level === undefined ? [] : [{ out, into, days, level }];
      }),
    )
    .sort((a, b) => a.level - b.level || a.days - b.days);

  const used = new Set<Movable>();
  const linked: [string, string][] = [];
  const proposed: [string, string][] = [];
  const open = ({ out, into }: { out: Movable; into: Movable }) =>
    !used.has(out) && !used.has(into);
  const take = (
    { out, into }: { out: Movable; into: Movable },
    pairs: [string, string][],
  ) => {
    used.add(out).add(into);
    pairs.push([out.id, into.id]);
  };
  // Con la stessa prova e lo stesso importo, quale va con quale non cambia
  // né i totali né i saldi: si prende la data più vicina.
  for (const item of candidates)
    if (item.level < 2 && open(item)) take(item, linked);

  const guesses = candidates.filter((item) => item.level >= 2 && open(item));
  const touching = (item: (typeof guesses)[number]) =>
    guesses.filter(({ out, into }) => out === item.out || into === item.into);
  for (const item of guesses) {
    if (!open(item)) continue;
    const near = touching(item).flatMap(touching);
    const outs = new Set(near.map(({ out }) => out));
    const intos = new Set(near.map(({ into }) => into));
    // Tanti invii quanti arrivi fra gli stessi due conti: sono tutti coppie.
    const closed =
      outs.size === intos.size &&
      new Set([...outs].map((row) => row.accountId)).size === 1 &&
      new Set([...intos].map((row) => row.accountId)).size === 1 &&
      near.every((entry) => touching(entry).every((two) => near.includes(two)));
    if (closed) take(item, item.level < 4 ? linked : proposed);
  }
  return { linked, proposed };
}
