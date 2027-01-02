/** Porta un campo, con il suo messaggio, nella parte visibile del pannello. */
export function revealField(item: Element | null | undefined) {
  const field = item?.closest('[data-slot="field"]');
  const list = field?.closest('.overflow-y-auto');
  if (!field || !list) return;
  const { top, bottom } = field.getBoundingClientRect();
  const seen = list.getBoundingClientRect();
  if (top < seen.top || bottom - top > seen.height)
    list.scrollTop += top - seen.top;
  else if (bottom > seen.bottom) list.scrollTop += bottom - seen.bottom;
}

/**
 * Su iPhone la tastiera copre la pagina senza ridurla: i pannelli in basso
 * leggono da qui quanto spazio resta e quanto devono salire.
 */
export function trackKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const root = document.documentElement.style;
  const update = () => {
    // Con lo zoom delle dita la parte visibile si riduce senza tastiera.
    const covered =
      view.scale > 1.01
        ? 0
        : Math.max(0, window.innerHeight - view.height - view.offsetTop);
    const next = `${covered > 80 ? covered : 0}px`;
    if (root.getPropertyValue('--keyboard') === next) return;
    root.setProperty('--keyboard', next);
    // Il pannello si è accorciato: il campo in cui si scrive resta in vista.
    revealField(document.querySelector('[role="dialog"] :focus'));
  };
  view.addEventListener('resize', update);
  view.addEventListener('scroll', update);
  update();
}
