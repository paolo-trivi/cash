import { ChevronDown, X, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';

/** Cosa si sta guardando: si legge a colpo d'occhio e si toglie con un tocco. */
export function FilterChip({
  label,
  hint,
  icon: Icon,
  action,
  ...button
}: {
  label: string;
  /** Cosa succede toccando, dove non è ovvio. */
  hint?: string;
  icon?: LucideIcon | undefined;
  /** `remove` lo toglie; `open` apre le altre scelte. */
  action: 'remove' | 'open';
  'aria-label'?: string;
  onClick: () => void;
}) {
  const Action = action === 'remove' ? X : ChevronDown;
  return (
    // Il pulsante è alto 44 punti anche se l'etichetta ne mostra meno.
    <button
      type="button"
      className="group flex min-h-[2.75rem] max-w-full min-w-[2.75rem] items-center text-left outline-none active:opacity-70"
      {...button}
    >
      <span
        className={cn(
          'flex min-h-8 max-w-full items-center gap-1.5 rounded-2xl border px-3 py-1 text-sm font-medium group-focus-visible:ring-3 group-focus-visible:ring-ring/50',
          action === 'remove'
            ? 'border-transparent bg-secondary text-secondary-foreground'
            : 'bg-background',
        )}
      >
        {Icon ? (
          <Icon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : null}
        <span className="flex min-w-0 flex-wrap gap-x-2 wrap-anywhere">
          {label}
          {hint ? (
            <span className="font-normal underline underline-offset-4">
              {hint}
            </span>
          ) : null}
        </span>
        <Action aria-hidden="true" className="size-4 shrink-0" />
      </span>
    </button>
  );
}
