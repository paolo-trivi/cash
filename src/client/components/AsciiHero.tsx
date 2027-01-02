import { useEffect, useRef, useState } from 'react';
import { cn } from 'cn';
import logoDark from '@/assets/logo-dark.svg';
import { INTRO_END_EVENT, LogoImages } from '@/components/Brand';

const RAMP = ' .·:-=+*#%@';
const LOGO_RAMP = '#%@&$8B';
const CELL_WIDTH = 8;
const CELL_HEIGHT = 13;
// 30 immagini al secondo, 15 sul telefono.
const FRAME_MS = 33;
const TOUCH_FRAME_MS = 66;
// Il logo ha una griglia più fitta, così le lettere restano leggibili: su un
// telefono è piccolo e i caratteri rimpiccioliscono con lui.
const LOGO_CELLS = 32;

/**
 * Il marchio originale di Cash: un campo di caratteri illuminato dal puntatore
 * o dal dito, con il logo tessuto con gli stessi caratteri.
 */
export function AsciiHero() {
  const heroRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logoRef = useRef<HTMLSpanElement>(null);
  // L'apertura arriva su un logo pieno, che poi si scioglie nei caratteri.
  const [solidLogo, setSolidLogo] = useState(true);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const hero = heroRef.current;
    const canvas = canvasRef.current;
    const anchor = logoRef.current;
    const ctx = canvas?.getContext('2d');
    const layer = document.createElement('canvas');
    const layerContext = layer.getContext('2d');
    if (!hero || !canvas || !anchor || !ctx || !layerContext) {
      setFallback(true);
      return;
    }
    const style = getComputedStyle(hero);
    let olive = '';
    let ivory = '';
    const readColors = () => {
      olive = style.getPropertyValue('--hero-glyphs').trim();
      ivory = style.getPropertyValue('--foreground').trim();
    };
    readColors();
    const mono = style.getPropertyValue('--font-mono').trim() || 'monospace';
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frameMs = matchMedia('(pointer: coarse)').matches
      ? TOUCH_FRAME_MS
      : FRAME_MS;
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, on: 0 };
    const start = performance.now();
    const logo = new Image();
    logo.src = logoDark;
    let mask: Uint8ClampedArray | undefined;
    let columns = 0;
    const box = { left: 0, top: 0, size: 0 };
    let logoMix = document.querySelector('.cash-intro') ? 0 : 1;
    let mixStart: number | undefined;
    let width = 0;
    let height = 0;
    let ratio = 1;
    let visible = true;
    let frame = 0;
    let lastDraw = 0;

    const gauss = (dx: number, dy: number, radius: number) =>
      Math.exp(-(dx * dx + dy * dy) / (2 * radius * radius));

    // Sotto il logo il campo resta vuoto: un pixel di `mask` per ogni cella.
    const buildMask = () => {
      if (!logo.complete || !logo.naturalWidth || !width) return;
      const heroRect = hero.getBoundingClientRect();
      const logoRect = anchor.getBoundingClientRect();
      box.left = logoRect.left - heroRect.left;
      box.top = logoRect.top - heroRect.top;
      box.size = logoRect.width;
      layer.width = Math.round(box.size * ratio);
      layer.height = Math.round(box.size * ratio);
      layerContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      columns = Math.ceil(width / CELL_WIDTH);
      const grid = document.createElement('canvas');
      grid.width = columns;
      grid.height = Math.ceil(height / CELL_HEIGHT);
      const gridContext = grid.getContext('2d');
      if (!gridContext) return;
      gridContext.drawImage(
        logo,
        box.left / CELL_WIDTH,
        box.top / CELL_HEIGHT,
        box.size / CELL_WIDTH,
        box.size / CELL_HEIGHT,
      );
      mask = gridContext.getImageData(0, 0, grid.width, grid.height).data;
    };

    // Caratteri fitti ritagliati sul contorno esatto del logo.
    const drawLogo = (time: number) => {
      const size = box.size;
      const cellWidth = size / LOGO_CELLS;
      const cellHeight = cellWidth * 1.5;
      layerContext.globalCompositeOperation = 'source-over';
      layerContext.clearRect(0, 0, size, size);
      layerContext.font = `${cellHeight * 1.17}px ${mono}`;
      layerContext.textBaseline = 'top';
      layerContext.fillStyle = ivory;
      // Una base leggera tiene chiare le lettere dove i caratteri lasciano vuoti.
      layerContext.globalAlpha = 0.35;
      layerContext.fillRect(0, 0, size, size);
      for (let row = 0, y = 0; y < size; row++, y += cellHeight)
        for (let column = 0, x = 0; x < size; column++, x += cellWidth) {
          const light =
            gauss(box.left + x - pointer.x, box.top + y - pointer.y, 60) *
            pointer.strength;
          // Luccica piano, più in fretta sotto il puntatore.
          const phase = column * 1.7 + row * 2.3 + time * (1.2 + light * 6);
          layerContext.globalAlpha = 0.8 + 0.2 * Math.sin(phase * 0.7);
          layerContext.fillText(
            LOGO_RAMP[
              Math.floor((Math.sin(phase) + 1) * 3.5) % LOGO_RAMP.length
            ]!,
            x,
            y,
          );
        }
      layerContext.globalAlpha = 1;
      layerContext.globalCompositeOperation = 'destination-in';
      layerContext.drawImage(logo, 0, 0, size, size);
      ctx.globalAlpha = logoMix;
      ctx.drawImage(layer, box.left, box.top, size, size);
      ctx.globalAlpha = 1;
    };

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.font = `${CELL_HEIGHT}px ${mono}`;
      ctx.textBaseline = 'top';
      const centerX = width / 2;
      const centerY = height / 2;
      const logoX = box.left + box.size / 2;
      const logoY = box.top + box.size / 2;
      const fadeWidth = width * 0.55;
      const fadeHeight = height * 0.95;
      // Due luci lente girano attorno al logo.
      const ax = centerX + Math.sin(time * 0.21) * width * 0.22;
      const ay = centerY + Math.cos(time * 0.17) * height * 0.25;
      const bx = centerX + Math.cos(time * 0.13) * width * 0.3;
      const by = centerY + Math.sin(time * 0.19) * height * 0.2;
      for (let row = 0, y = 0; y < height; row++, y += CELL_HEIGHT)
        for (let column = 0, x = 0; x < width; column++, x += CELL_WIDTH) {
          if (mask && mask[(row * columns + column) * 4 + 3]! > 8) continue;
          const wave =
            0.5 +
            0.25 *
              Math.sin(x * 0.018 + time * 0.6) *
              Math.cos(y * 0.05 - time * 0.4) +
            0.25 * Math.sin((x + y) * 0.011 - time * 0.3);
          const ambient = Math.min(
            1,
            0.55 * gauss(x - ax, y - ay, width * 0.16) +
              0.45 * gauss(x - bx, y - by, width * 0.2),
          );
          const light =
            gauss(x - pointer.x, y - pointer.y, 70) * pointer.strength;
          // Un alone più scuro stacca il logo dal campo.
          const halo = box.size
            ? 1 - 0.75 * gauss(x - logoX, y - logoY, box.size * 0.45)
            : 1;
          // Più forte attorno al logo, si scioglie verso i bordi.
          const fade = Math.max(
            0,
            1 - Math.hypot((x - centerX) / fadeWidth, (y - logoY) / fadeHeight),
          );
          const level = Math.min(
            1,
            wave * 0.55 * (0.35 + ambient) * halo * Math.min(1, fade * 1.6) +
              light * 0.8,
          );
          const char =
            RAMP[Math.min(RAMP.length - 1, Math.floor(level * RAMP.length))]!;
          if (char === ' ') continue;
          ctx.fillStyle = light > 0.25 ? ivory : olive;
          ctx.globalAlpha = 0.25 + level * 0.75;
          ctx.fillText(char, x, y);
        }
      ctx.globalAlpha = 1;
      if (mask) drawLogo(time);
    };

    const loop = (now: number) => {
      if (!visible || document.hidden) {
        frame = 0;
        return;
      }
      pointer.x += (pointer.targetX - pointer.x) * 0.12;
      pointer.y += (pointer.targetY - pointer.y) * 0.12;
      pointer.strength += (pointer.on - pointer.strength) * 0.06;
      if (mixStart !== undefined) logoMix = Math.min(1, (now - mixStart) / 700);
      if (now - lastDraw >= frameMs) {
        lastDraw = now;
        draw((now - start) / 1000);
      }
      frame = requestAnimationFrame(loop);
    };
    const wake = () => {
      if (!reduced && !frame && visible && !document.hidden)
        frame = requestAnimationFrame(loop);
    };

    const resize = () => {
      const rect = hero.getBoundingClientRect();
      ratio = Math.min(2, devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      buildMask();
      // Cambiare misura svuota il canvas: si ridisegna subito, senza un lampo.
      // Con il movimento ridotto è sempre la stessa immagine ferma.
      draw(reduced ? 4 : (performance.now() - start) / 1000);
    };
    const onMove = (event: PointerEvent) => {
      if (reduced) return;
      const rect = hero.getBoundingClientRect();
      pointer.targetX = event.clientX - rect.left;
      pointer.targetY = event.clientY - rect.top;
      if (
        pointer.targetX < 0 ||
        pointer.targetY < 0 ||
        pointer.targetX > rect.width ||
        pointer.targetY > rect.height
      ) {
        pointer.on = 0;
        return;
      }
      if (pointer.strength < 0.01) {
        pointer.x = pointer.targetX;
        pointer.y = pointer.targetY;
      }
      // Un tocco dura poco: la luce si accende subito e poi sfuma.
      if (event.type === 'pointerdown') pointer.strength = 0.8;
      pointer.on = 1;
    };
    const onLeave = () => {
      pointer.on = 0;
    };
    const onRelease = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') onLeave();
    };
    // Il tema cambia con quello del dispositivo, anche ad app aperta.
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const onTheme = () => {
      readColors();
      if (reduced) draw(4);
    };
    const onIntroEnd = () => {
      mixStart = performance.now();
      if (reduced) {
        logoMix = 1;
        draw(4);
      }
      setSolidLogo(false);
    };
    if (logoMix === 1) setSolidLogo(false);

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(hero);
    const intersectionObserver = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      wake();
    });
    intersectionObserver.observe(hero);
    // Il campo non riceve i tocchi: segue il puntatore da tutta la finestra.
    dark.addEventListener('change', onTheme);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerdown', onMove);
    window.addEventListener('pointerup', onRelease);
    window.addEventListener('pointercancel', onRelease);
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener(INTRO_END_EVENT, onIntroEnd, { once: true });
    // Il logo e il carattere possono arrivare dopo la prima immagine.
    void Promise.all([
      logo.decode(),
      document.fonts.load(`${CELL_HEIGHT}px ${mono}`, RAMP).catch(() => []),
    ])
      .then(() => {
        buildMask();
        if (reduced) draw(4);
      })
      .catch(() => setFallback(true));
    wake();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      dark.removeEventListener('change', onTheme);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onMove);
      window.removeEventListener('pointerup', onRelease);
      window.removeEventListener('pointercancel', onRelease);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener(INTRO_END_EVENT, onIntroEnd);
    };
  }, []);

  return (
    <div aria-hidden="true" className="relative h-22 md:h-34">
      {/* Solo intorno al logo: sotto cominciano i testi, e restano puliti. */}
      <div
        ref={heroRef}
        className="ascii-hero pointer-events-none absolute -inset-x-4 -top-2 -bottom-4 -z-10 md:-inset-x-6 md:-top-6 md:-bottom-5"
      >
        <canvas ref={canvasRef} className="absolute inset-0 size-full" />
      </div>
      {/* Il posto del logo: ci arriva l'apertura e ci disegna il canvas. */}
      <span
        ref={logoRef}
        className="ascii-hero-logo pointer-events-none absolute top-1/2 left-1/2 size-22 -translate-1/2 md:size-30"
      >
        <span
          className={cn(
            'block size-full transition-opacity duration-700 motion-reduce:transition-none',
            !solidLogo && !fallback && 'opacity-0',
          )}
        >
          <LogoImages />
        </span>
      </span>
    </div>
  );
}
