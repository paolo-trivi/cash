import type { ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Card } from '@/components/ui/card';

/** Un riquadro di una riga sola: dice l'essenziale e porta al resto. */
export function LinkRow({
  icon: Icon,
  title,
  value,
  urgent,
  dialog,
  onClick,
  children,
}: {
  icon: LucideIcon;
  title: string;
  value?: ReactNode;
  /** Qualcosa non funziona: l'icona lo fa notare. */
  urgent?: boolean;
  /** Apre un pannello invece di un'altra sezione. */
  dialog?: boolean;
  onClick: () => void;
  /** Una riga più piccola sotto il titolo; va a capo, non si taglia. */
  children?: ReactNode;
}) {
  return (
    <Card className="min-w-0 py-0">
      <button
        type="button"
        aria-haspopup={dialog ? 'dialog' : undefined}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted active:bg-muted/60"
        onClick={onClick}
      >
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 md:size-8',
            urgent &&
              'bg-destructive/10 text-destructive dark:bg-destructive/25',
          )}
        >
          <Icon aria-hidden="true" className="size-[1.125rem]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium max-md:text-[0.9375rem]">
            {title}
          </span>
          {children ? (
            <span className="block text-xs text-pretty wrap-anywhere text-muted-foreground">
              {children}
            </span>
          ) : null}
        </span>
        {value ? (
          <span className="shrink-0 font-medium tabular-nums">{value}</span>
        ) : null}
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      </button>
    </Card>
  );
}
