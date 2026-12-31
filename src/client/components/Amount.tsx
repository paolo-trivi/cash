import { useSyncExternalStore } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { eur } from '@domain/money';
import { Button } from '@/components/ui/button';

const KEY = 'cash.hideAmounts';
let hidden = localStorage.getItem(KEY) === '1';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const toggle = () => {
  hidden = !hidden;
  localStorage.setItem(KEY, hidden ? '1' : '0');
  listeners.forEach((listener) => listener());
};
const useAmountsHidden = () => useSyncExternalStore(subscribe, () => hidden);

/** Un importo in centesimi. Nascosto ha larghezza fissa: non rivela l'ordine di grandezza. */
export function Amount({ cents, plus }: { cents: number; plus?: boolean }) {
  if (useAmountsHidden())
    return (
      <span
        role="img"
        aria-label="Importo nascosto"
        className="amount-glyphs font-mono tracking-tight"
      >
        ·:-=+*#
      </span>
    );
  return (
    <>
      {plus && cents > 0 ? '+' : ''}
      {eur(cents)}
    </>
  );
}

export function AmountsToggle() {
  const isHidden = useAmountsHidden();
  const label = isHidden ? 'Mostra importi' : 'Nascondi importi';
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={toggle}
    >
      {isHidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
    </Button>
  );
}
