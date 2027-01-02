import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from 'cn';

/**
 * Qualcosa di più largo dello schermo. Scorre di lato, anche da tastiera, e la
 * sfumatura sul bordo dice che a destra c'è altro. Con una prima colonna ferma,
 * `className` può fissare dove si fermano le altre.
 */
export function SideScroll({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  const [more, setMore] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const element = box.current!;
    const measure = () => {
      const beyond = element.scrollWidth - element.clientWidth;
      setScrolls(beyond > 1);
      setScrolled(element.scrollLeft > 1);
      setMore(beyond - element.scrollLeft > 1);
    };
    const observer = new ResizeObserver(measure);
    for (const item of [element, ...element.children]) observer.observe(item);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, []);
  return (
    <div className="relative">
      <div
        ref={box}
        role="region"
        aria-label={label}
        // Se ci sta tutto, il Tab non si ferma qui per niente.
        tabIndex={scrolls ? 0 : undefined}
        data-scrolled={scrolled || undefined}
        className={cn(
          'group/scroll overflow-x-auto overscroll-x-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        {children}
      </div>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-0 right-0 w-12 bg-linear-to-l from-card to-transparent transition-opacity motion-reduce:transition-none',
          !more && 'opacity-0',
        )}
      />
    </div>
  );
}
