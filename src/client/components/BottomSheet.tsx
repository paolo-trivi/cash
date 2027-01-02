import { useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useSheetDrag } from '@/hooks/use-sheet-drag';

/** Il segno che il pannello si tira giù con il dito. Solo sul telefono. */
export const SheetHandle = () => (
  <div
    aria-hidden="true"
    className="absolute inset-x-0 top-2 mx-auto h-1 w-9 rounded-full bg-muted-foreground/40 md:hidden"
  />
);

/** L'intestazione da cui si trascina: qui il dito non fa scorrere la pagina. */
export const SHEET_GRIP = 'max-md:touch-none max-md:select-none max-md:pt-5';

/** Pannello che sale dal basso, a portata di pollice. */
export function BottomSheet({
  title,
  onClose,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const drag = useSheetDrag(popup, { mayClose: () => true, onClose });
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        ref={popup}
        // Mai su un campo: aprirebbe la tastiera sopra le scelte.
        initialFocus={popup}
        className="gap-0 text-base"
      >
        <SheetHeader className={cn('shrink-0 pr-16', SHEET_GRIP)} {...drag}>
          <SheetHandle />
          <SheetTitle className="text-lg font-semibold">{title}</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {children}
        </div>
        {footer ? (
          <div className="shrink-0 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export interface Action {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}

/** Un menu di azioni nel pannello in basso. */
export function ActionSheet({
  title,
  actions,
  onClose,
}: {
  title: string;
  actions: Action[];
  onClose: () => void;
}) {
  return (
    <BottomSheet title={title} onClose={onClose}>
      <ul className="-mx-4 divide-y">
        {actions.map(({ label, icon: Icon, onClick, disabled }) => (
          <li key={label}>
            <button
              type="button"
              disabled={disabled}
              className="flex min-h-14 w-full items-center gap-3 px-4 text-left outline-none focus-visible:bg-muted active:bg-muted disabled:opacity-50"
              onClick={() => {
                onClose();
                onClick();
              }}
            >
              <Icon
                aria-hidden="true"
                strokeWidth={1.75}
                className="size-5 text-muted-foreground"
              />
              {label}
            </button>
          </li>
        ))}
      </ul>
    </BottomSheet>
  );
}
