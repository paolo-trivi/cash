import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { cn } from 'cn';
import logoDark from '@/assets/logo-dark.svg';
import logoLight from '@/assets/logo-light.svg';
import { LOADING_MS, SLOW_MS } from '@/lib/startup';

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
  const [wait, setWait] = useState<'short' | 'long' | 'slow'>('short');
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setEntered(true), reduced ? 0 : INTRO_MS);
    const long = setTimeout(() => setWait('long'), LOADING_MS);
    const slow = setTimeout(() => setWait('slow'), SLOW_MS);
    return () => [timer, long, slow].forEach(clearTimeout);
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
    <div className="cash-intro">
      <span aria-hidden="true" className="cash-intro-logo">
        <LogoImages />
      </span>
      {/* Sempre presente: VoiceOver legge solo ciò che cambia al suo interno. */}
      <div role="status" className="cash-intro-status">
        {wait === 'short' ? (
          <span className="sr-only">Apro Cash</span>
        ) : (
          <p className="font-medium">Carico i dati…</p>
        )}
        {wait === 'slow' ? (
          <p className="mt-1 text-sm">
            Ci sta mettendo più del solito. Controlla la connessione.
          </p>
        ) : null}
      </div>
    </div>
  );
}
