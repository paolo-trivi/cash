import type { Rule } from './model';

export const normalizeDescription = (value: string): string =>
  value.trim().replace(/\s+/g, ' ');

/** Solo lettere e cifre: «PAYPAL *Netflix» corrisponde a «paypal netflix». */
const ruleKey = (value: string): string =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** La categoria della regola più specifica, cioè con il testo più lungo. */
export function matchRule(
  description: string,
  rules: Pick<Rule, 'matchText' | 'categoryId'>[],
): string | null {
  const text = ruleKey(description);
  let best: { length: number; categoryId: string } | undefined;
  for (const rule of rules) {
    const key = ruleKey(rule.matchText);
    if (key && text.includes(key) && key.length > (best?.length ?? 0))
      best = { length: key.length, categoryId: rule.categoryId };
  }
  return best?.categoryId ?? null;
}
