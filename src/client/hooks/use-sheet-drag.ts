import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  closesOnRelease,
  DRAG_SLOP,
  dragOffset,
  dragSpeed,
  type Point,
} from '@/lib/drag';

const SLIDE_MS = 200;
/**
 * Il gesto è già servito a muovere il pannello: senza questo, dopo un colpo
 * veloce il browser ignora il tocco successivo.
 */
const holdTouch = (header: HTMLElement | null) => {
  const hold = (event: TouchEvent) => event.preventDefault();
  header?.addEventListener('touchmove', hold, { passive: false });
  return () => header?.removeEventListener('touchmove', hold);
};
const still = matchMedia('(prefers-reduced-motion: reduce)');

/**
 * Sul telefono un pannello si chiude tirandolo giù dall'intestazione. Le
 * proprietà restituite vanno sull'intestazione: il contenuto continua a
 * scorrere da solo.
 */
export function useSheetDrag(
  popup: RefObject<HTMLElement | null>,
  {
    mayClose,
    onClose,
  }: {
    /** `false` per restare aperto: per esempio c'è qualcosa da salvare. */
    mayClose: () => boolean;
    onClose: () => void;
  },
) {
  const isMobile = useIsMobile();
  const points = useRef<Point[]>([]);
  const phase = useRef<'idle' | 'pressed' | 'dragging' | 'closing'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!isMobile) return {};

  /** Mette il pannello più in basso di `offset`; il velo dietro lo segue. */
  const place = (offset: number, slide: boolean) => {
    const sheet = popup.current!;
    const veil = sheet
      .closest('[data-base-ui-portal]')
      ?.querySelector<HTMLElement>(':scope > [data-slot$="-overlay"]');
    const transition =
      slide && !still.matches ? `all ${SLIDE_MS}ms ease-out` : 'none';
    sheet.style.transition = transition;
    sheet.style.transform = offset ? `translateY(${offset}px)` : '';
    if (!veil) return;
    veil.style.transition = transition;
    veil.style.opacity = offset ? `${1 - offset / sheet.offsetHeight}` : '';
  };
  const release = (event: PointerEvent, cancelled: boolean) => {
    const dragged = phase.current === 'dragging';
    phase.current = 'idle';
    if (!dragged || !popup.current) return;
    points.current.push({ at: event.timeStamp, y: event.clientY });
    const closes =
      !cancelled &&
      closesOnRelease({
        offset: dragOffset(points.current[0]!.y, event.clientY),
        height: popup.current.offsetHeight,
        speed: dragSpeed(points.current),
      }) &&
      mayClose();
    if (!closes) return place(0, true);
    phase.current = 'closing';
    place(popup.current.offsetHeight, true);
    timer.current = setTimeout(onClose, still.matches ? 0 : SLIDE_MS);
  };
  return {
    ref: holdTouch,
    onPointerDown: (event: PointerEvent) => {
      if (phase.current !== 'idle' || !event.isPrimary || event.button) return;
      phase.current = 'pressed';
      points.current = [{ at: event.timeStamp, y: event.clientY }];
      // Da subito: il dito può uscire dall'intestazione prima di muoversi.
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent) => {
      const from = points.current[0]?.y;
      if (from === undefined || !event.isPrimary) return;
      if (
        phase.current === 'pressed' &&
        Math.abs(event.clientY - from) > DRAG_SLOP
      )
        phase.current = 'dragging';
      if (phase.current !== 'dragging') return;
      points.current.push({ at: event.timeStamp, y: event.clientY });
      place(dragOffset(from, event.clientY), false);
    },
    onPointerUp: (event: PointerEvent) => release(event, false),
    onPointerCancel: (event: PointerEvent) => release(event, true),
  };
}
