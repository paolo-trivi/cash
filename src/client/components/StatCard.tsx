import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Sparkline } from '@/components/Sparkline';
import { Card } from '@/components/ui/card';

/** Riquadro con una riga di numeri, divisi da linee sottili. */
export function StatGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Card role="group" aria-label={label} className="min-w-0 gap-0 py-0">
      {/* Sul computer il numero principale ha un po' più di posto. */}
      <div className="grid min-w-0 grid-cols-2 lg:grid-cols-4 lg:has-data-hero:grid-cols-[1.25fr_1fr_1fr_1fr]">
        {children}
      </div>
    </Card>
  );
}

export function StatCard({
  title,
  icon: Icon,
  value,
  wide,
  hero,
  row,
  action,
  trend,
  foot,
  children,
}: {
  title: string;
  icon: LucideIcon;
  value: ReactNode;
  /** Sul telefono occupa tutta la riga; `hero` è il numero principale. */
  wide?: boolean;
  hero?: boolean;
  /** Sul telefono una riga sola: il nome a sinistra, il numero a destra. */
  row?: boolean;
  /** Accanto al titolo, per esempio dove si legge di più. */
  action?: ReactNode;
  /** Linea di tendenza sotto il numero. */
  trend?: number[];
  /** In fondo, largo quanto il riquadro: ciò che segue dal numero. */
  foot?: ReactNode;
  children?: ReactNode;
}) {
  return (
    // L'ombra disegna le linee a sinistra e in alto; il riquadro la taglia sui bordi.
    <div
      data-hero={hero || undefined}
      className={cn(
        'flex min-w-0 flex-col gap-1 p-4 shadow-[-1px_-1px_0_var(--border)] md:gap-1.5',
        (wide || row) && 'max-lg:col-span-2',
        row &&
          'max-lg:grid max-lg:grid-cols-[1fr_auto] max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-0 max-lg:py-3',
        hero && 'bg-primary/5',
      )}
    >
      <div
        className={cn(
          'flex min-h-5 items-center gap-2 text-sm font-medium text-muted-foreground',
          row || 'max-md:flex-wrap',
          action && 'flex-wrap',
        )}
      >
        {/* Se non ci sta, va a capo `action`, non il nome. */}
        <span className={action ? 'flex items-center gap-2' : 'contents'}>
          <Icon
            className={cn('size-4 shrink-0', hero && 'dark:text-primary')}
            aria-hidden="true"
          />
          <span className="min-w-0">{title}</span>
        </span>
        {action ? (
          <span className="ml-auto shrink-0 font-normal">{action}</span>
        ) : null}
      </div>
      <p
        className={cn(
          'text-xl leading-tight font-semibold tracking-tight wrap-anywhere tabular-nums max-[359px]:text-base sm:text-2xl',
          hero && 'max-lg:text-3xl',
          row && 'max-lg:row-span-2 max-lg:text-right max-lg:text-xl',
        )}
      >
        {value}
      </p>
      {children ? (
        <div
          className={cn(
            'text-xs text-muted-foreground',
            // Sotto il nome, allineato al testo e non all'icona.
            row && 'max-lg:col-start-1 max-lg:pl-6',
          )}
        >
          {children}
        </div>
      ) : null}
      {trend ? <Sparkline values={trend} className="mt-auto pt-1" /> : null}
      {foot ? <div className="-mx-4 mt-auto -mb-4 pt-2">{foot}</div> : null}
    </div>
  );
}
