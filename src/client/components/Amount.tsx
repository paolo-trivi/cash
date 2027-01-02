import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { eur } from '@domain/money';
import { Button } from '@/components/ui/button';

export const HIDE_KEY = 'cash.hideAmounts';
let hidden = localStorage.getItem(HIDE_KEY) === '1';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const toggle = () => {
  hidden = !hidden;
  localStorage.setItem(HIDE_KEY, hidden ? '1' : '0');
  listeners.forEach((listener) => listener());
};
export const useAmountsHidden = () =>
  useSyncExternalStore(subscribe, () => hidden);

/** Al posto di un importo dentro un grafico, dove non entra un componente. */
const HIDDEN_TEXT = '·:-=+*#';
/**
 * L'importo come testo, per i grafici: assi, etichette e dettagli sono
 * disegnati da funzioni, non da componenti, e `Amount` lì non si può usare.
 */
export const useEuroText = (): ((cents: number) => string) => {
  const isHidden = useAmountsHidden();
  return (cents) => (isHidden ? HIDDEN_TEXT : eur(cents));
};

// I caratteri del campo della Panoramica.
const GLYPHS = '·:-=+*#%@';
// Misura fissa: un importo nascosto non rivela l'ordine di grandezza.
const COLUMNS = 14;
const ROWS = 2;
const FRAMES = 10;
const FRAME_MS = 45;
const FIELD_MS = 90;

const scramble = (length: number) =>
  Array.from(
    { length },
    () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
  ).join('');

/** L'onda della Panoramica, in piccolo. */
const field = (time: number, seed: number) =>
  Array.from({ length: ROWS }, (_, row) =>
    Array.from({ length: COLUMNS }, (_, column) => {
      const phase = column * 0.9 + row * 2.3 + seed + time;
      const level = (Math.sin(phase) * Math.cos(phase * 0.37 - row) + 1) / 2;
      return GLYPHS[
        Math.min(GLYPHS.length - 1, Math.floor(level * GLYPHS.length))
      ];
    }).join(''),
  ).join('\n');

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** L'importo originale di Cash: si scioglie in un piccolo campo di caratteri e poi si ricompone. */
function LivingAmount({ text, isHidden }: { text: string; isHidden: boolean }) {
  const [seed] = useState(() => Math.random() * 100);
  const [time, setTime] = useState(0);
  const [frame, setFrame] = useState<string>();
  const previous = useRef(isHidden);
  useEffect(() => {
    if (!isHidden || still()) return;
    const timer = setInterval(() => setTime((value) => value + 0.16), FIELD_MS);
    return () => clearInterval(timer);
  }, [isHidden]);
  useEffect(() => {
    if (previous.current === isHidden) return;
    previous.current = isHidden;
    if (still()) return;
    let step = 0;
    const timer = setInterval(() => {
      step++;
      if (step >= FRAMES) {
        clearInterval(timer);
        setFrame(undefined);
        return;
      }
      const swept = Math.floor((step / FRAMES) * text.length);
      setFrame(
        isHidden
          ? scramble(swept) + text.slice(swept)
          : text.slice(0, swept) + scramble(text.length - swept),
      );
    }, FRAME_MS);
    return () => {
      clearInterval(timer);
      setFrame(undefined);
    };
  }, [isHidden, text]);
  if (frame !== undefined)
    return (
      <span aria-hidden="true" className="amount-glyphs">
        {frame}
      </span>
    );
  if (!isHidden) return <>{text}</>;
  return (
    <span
      role="img"
      aria-label="Importo nascosto"
      className="amount-glyphs inline-block align-middle font-mono text-[max(0.5em,0.5rem)] leading-none font-normal tracking-normal whitespace-pre"
    >
      {field(time, seed)}
    </span>
  );
}

/** Un importo in centesimi. */
export function Amount({
  cents,
  plus,
  living,
}: {
  cents: number;
  plus?: boolean;
  /** Animato quando è nascosto: solo per i numeri grandi, non per gli elenchi. */
  living?: boolean;
}) {
  const isHidden = useAmountsHidden();
  const text = `${plus && cents > 0 ? '+' : ''}${eur(cents)}`;
  if (living) return <LivingAmount text={text} isHidden={isHidden} />;
  if (isHidden)
    return (
      <span
        role="img"
        aria-label="Importo nascosto"
        className="amount-glyphs font-mono tracking-tight"
      >
        ·:-=+*#
      </span>
    );
  return <>{text}</>;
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
