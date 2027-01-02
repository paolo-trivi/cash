/** Sotto questi pixel è un tocco, non un trascinamento. */
export const DRAG_SLOP = 6;

/** Quanto il pannello segue il dito: verso l'alto non si muove. */
export const dragOffset = (from: number, to: number): number =>
  Math.max(0, to - from);

/** Una posizione del dito: millisecondi e pixel. */
export interface Point {
  at: number;
  y: number;
}

/** La velocità verso il basso nell'ultimo decimo di secondo, in px/ms. */
export function dragSpeed(points: Point[]): number {
  const last = points.at(-1);
  const first = last && points.find((point) => last.at - point.at <= 100);
  return !last || !first || last.at === first.at
    ? 0
    : (last.y - first.y) / (last.at - first.at);
}

/**
 * Lasciando il dito il pannello si chiude se è sceso di un quarto (mai più di
 * 160 px, o un pannello alto non si chiuderebbe con il pollice) o se il gesto
 * è stato veloce. Chi ci ripensa e torna su lo tiene aperto.
 */
export function closesOnRelease({
  offset,
  height,
  speed,
}: {
  offset: number;
  height: number;
  speed: number;
}): boolean {
  if (speed < -0.2) return false;
  return offset >= Math.min(160, height / 4) || (offset >= 24 && speed > 0.5);
}
