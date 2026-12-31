import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { cn } from 'cn';
import logoDark from '@/assets/logo-dark.svg';
import logoLight from '@/assets/logo-light.svg';

/** Il logo originale, chiaro o scuro come il tema. */
export function LogoImages() {
  return (
    <>
      <img src={logoLight} alt="" className="size-full dark:hidden" />
      <img src={logoDark} alt="" className="hidden size-full dark:block" />
    </>
  );
}

/** Il logo dell'intestazione: qui arriva quello dell'apertura. */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('cash-brand shrink-0', className)}>
      <LogoImages />
    </span>
  );
}

/** Parte quando il logo dell'apertura è arrivato al suo posto. */
export const INTRO_END_EVENT = 'cash-intro-end';
const INTRO_MS = 700;

/**
 * L'apertura originale di Cash: copre il caricamento, poi il logo scivola in
 * quello della pagina (dove il browser lo permette).
 */
export function LaunchIntro({ ready }: { ready: boolean }) {
  const [shown, setShown] = useState(true);
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setEntered(true), reduced ? 0 : INTRO_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!shown || !ready || !entered) return;
    const end = () => window.dispatchEvent(new Event(INTRO_END_EVENT));
    const hide = () => flushSync(() => setShown(false));
    // Fuori dall'effetto: flushSync non può girare durante un render.
    queueMicrotask(() => {
      if ('startViewTransition' in document)
        document.startViewTransition(hide).finished.then(end, end);
      else {
        hide();
        end();
      }
    });
  }, [shown, ready, entered]);
  if (!shown) return null;
  return (
    <div className="cash-intro" role="status" aria-label="Caricamento">
      <span className="cash-intro-logo">
        <LogoImages />
      </span>
    </div>
  );
}
