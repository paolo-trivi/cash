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
      <div className="grid min-w-0 grid-cols-2 lg:grid-cols-4">{children}</div>
    </Card>
  );
}

export function StatCard({
  title,
  icon: Icon,
  value,
  wide,
  hero,
  trend,
  children,
}: {
  title: string;
  icon: LucideIcon;
  value: ReactNode;
  /** Sul telefono occupa tutta la riga; `hero` è il numero principale. */
  wide?: boolean;
  hero?: boolean;
  /** Linea di tendenza sotto il numero. */
  trend?: number[];
  children?: ReactNode;
}) {
  return (
    // L'ombra disegna le linee a sinistra e in alto; il riquadro la taglia sui bordi.
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1 p-4 shadow-[-1px_-1px_0_var(--border)] md:gap-1.5',
        wide && 'max-lg:col-span-2',
        hero && 'bg-primary/5',
      )}
    >
      <div className="flex min-h-5 items-center gap-2 text-sm font-medium text-muted-foreground">
        <Icon
          className={cn('size-4 shrink-0', hero && 'dark:text-primary')}
          aria-hidden="true"
        />
        <span className="min-w-0">{title}</span>
      </div>
      <p
        className={cn(
          'text-xl leading-tight font-semibold tracking-tight wrap-anywhere tabular-nums max-[359px]:text-base sm:text-2xl',
          hero && 'max-lg:text-3xl',
        )}
      >
        {value}
      </p>
      {children ? (
        <div className="text-xs text-muted-foreground">{children}</div>
      ) : null}
      {trend ? <Sparkline values={trend} className="mt-auto pt-1" /> : null}
    </div>
  );
}
