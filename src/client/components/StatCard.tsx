import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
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
  children,
}: {
  title: string;
  icon: LucideIcon;
  value: ReactNode;
  children?: ReactNode;
}) {
  return (
    // L'ombra disegna le linee a sinistra e in alto; il riquadro la taglia sui bordi.
    <div className="flex min-w-0 flex-col gap-1.5 p-4 shadow-[-1px_-1px_0_var(--border)]">
      <div className="flex min-h-5 items-center gap-2 text-sm font-medium text-muted-foreground">
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{title}</span>
      </div>
      <p className="text-lg leading-tight font-semibold tracking-tight wrap-anywhere sm:text-2xl">
        {value}
      </p>
      {children ? (
        <div className="text-xs text-muted-foreground">{children}</div>
      ) : null}
    </div>
  );
}
