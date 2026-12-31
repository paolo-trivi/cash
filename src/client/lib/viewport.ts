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
    root.setProperty('--keyboard', `${covered > 80 ? covered : 0}px`);
  };
  view.addEventListener('resize', update);
  view.addEventListener('scroll', update);
  update();
}
