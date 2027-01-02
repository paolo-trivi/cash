import { useCallback, useRef, useState } from 'react';
import { formPrint, unsavedTracker } from '@/lib/unsaved';

/** I campi, più i pulsanti che mostrano una scelta fatta altrove. */
const CONTROLS =
  'input, select, textarea, button[aria-haspopup], [role="checkbox"], [role="switch"]';

const print = (form: HTMLFormElement) =>
  formPrint(
    [...form.querySelectorAll<HTMLElement>(CONTROLS)].map((item) =>
      item instanceof HTMLInputElement ||
      item instanceof HTMLSelectElement ||
      item instanceof HTMLTextAreaElement
        ? {
            type: item.type,
            value: item.value,
            checked: item instanceof HTMLInputElement && item.checked,
          }
        : {
            type: 'button',
            value: `${item.ariaChecked ?? ''}${item.textContent}`,
            checked: false,
          },
    ),
  );

/**
 * Tiene d'occhio un modulo intero, qualunque campo contenga. `watch` va sul
 * `form`; `unsaved` dice se chiudendolo si perde qualcosa.
 */
export function useUnsaved() {
  const [tracker] = useState(unsavedTracker);
  const form = useRef<HTMLFormElement>(null);
  const watch = useCallback(
    (node: HTMLFormElement | null) => {
      form.current = node;
      if (!node) return;
      const before = () => tracker.before(print(node));
      const touchIf = (selector: string) => (event: Event) => {
        if ((event.target as Element).closest(selector)) tracker.touch();
      };
      // Eventi del browser, non di React: quelli di un pannello aperto sopra
      // risalirebbero fin qui.
      const stop = new AbortController();
      const on = (names: string[], listener: (event: Event) => void) =>
        names.forEach((name) =>
          node.addEventListener(name, listener, {
            capture: true,
            signal: stop.signal,
          }),
        );
      on(['focusin', 'pointerdown', 'keydown', 'beforeinput'], before);
      on(['input', 'change'], tracker.touch);
      on(['click'], touchIf('button, label, [role]'));
      // Un menu si apre già premendo, e la scelta avviene fuori dal modulo.
      on(['pointerdown', 'keydown'], touchIf('[aria-haspopup]'));
      before();
      return () => stop.abort();
    },
    [tracker],
  );
  return {
    watch,
    unsaved: () =>
      Boolean(form.current && tracker.unsaved(print(form.current))),
  };
}
