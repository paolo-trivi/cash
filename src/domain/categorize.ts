import { readableDescription } from './bank-text';
import { matchRule } from './rules';
import type { Rule } from './model';

export interface Categorized {
  description: string;
  importKey: string | null;
  categoryId: string;
}

const PAYPAL = /\s*\(PayPal\)$/i;
/** Un addebito PayPal non dice cosa si è comprato; la sua commissione sì. */
const opaque = (text: string) =>
  /paypal/i.test(text) && !/^(?:commissione|comm\/sp)\b/i.test(text);
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}]/gu, '');

/** La descrizione della banca, anche se poi è stata cambiata a mano. */
function importedDescription(key: string | null): string | undefined {
  if (!key) return undefined;
  try {
    const identity: unknown = JSON.parse(key.slice(key.indexOf(':') + 1));
    const value = Array.isArray(identity) ? identity[2] : undefined;
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Propone la categoria: prima le regole, poi le scelte già fatte per le stesse
 * descrizioni. Una descrizione usata con categorie diverse non decide nulla.
 */
export function categorizer(
  rules: Pick<Rule, 'matchText' | 'categoryId'>[],
  history: Categorized[],
) {
  const learn = () => new Map<string, Map<string, number>>();
  const bank = learn();
  const paypal = learn();
  const add = (map: typeof bank, text: string, categoryId: string) => {
    const key = letters(text);
    if (key.length < 5) return;
    const counts = map.get(key) ?? new Map<string, number>();
    counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
    map.set(key, counts);
  };
  for (const { description, importKey, categoryId } of history) {
    if (PAYPAL.test(description))
      add(paypal, description.replace(PAYPAL, ''), categoryId);
    else
      for (const text of new Set([
        description,
        importedDescription(importKey) ?? description,
        readableDescription(importedDescription(importKey) ?? description),
      ]))
        if (!opaque(text)) add(bank, text, categoryId);
  }
  const winner = (counts: Map<string, number>): string | null => {
    let total = 0;
    let best: [string, number] = ['', 0];
    for (const entry of counts) {
      total += entry[1];
      if (entry[1] > best[1]) best = entry;
    }
    return best[1] / total >= 0.75 ? best[0] : null;
  };
  const lookup = (map: typeof bank, text: string, minimum: number) => {
    const key = letters(text);
    const exact = map.get(key);
    if (exact) return winner(exact);
    let longest = '';
    for (const candidate of map.keys())
      if (
        candidate.length >= minimum &&
        candidate.length > longest.length &&
        key.includes(candidate)
      )
        longest = candidate;
    return longest ? winner(map.get(longest)!) : null;
  };
  return {
    bank: (text: string) =>
      matchRule(text, rules) ?? (opaque(text) ? null : lookup(bank, text, 8)),
    paypal: (merchant: string) =>
      matchRule(merchant, rules) ?? lookup(paypal, merchant, 5),
  };
}
