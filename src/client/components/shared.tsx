import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Plus,
  type LucideIcon,
} from 'lucide-react';
import { cn } from 'cn';
import { shiftMonth } from '@domain/dates';
import { categoryTree } from '@domain/summary';
import {
  ActionSheet,
  SHEET_GRIP,
  SheetHandle,
  type Action,
} from '@/components/BottomSheet';
import { CategorySelect } from '@/components/CategorySelect';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SelectField } from '@/components/ui/selection-field';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSheetDrag } from '@/hooks/use-sheet-drag';
import { useUnsaved } from '@/hooks/use-unsaved';
import { fieldProblem } from '@/lib/fields';
import { monthIt } from '@/lib/format';
import { useStore } from '@/lib/store';
import { revealField } from '@/lib/viewport';

/** Cosa correggere, campo per campo, finché il valore resta quello rifiutato. */
type Problems = Record<string, { value: string; message: string }>;
const FieldProblems = createContext<Problems>({});

type FormControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
/** I campi da correggere, dall'alto in basso. */
const wrongFields = (form: HTMLFormElement) =>
  [...form.elements].filter(
    (item): item is FormControl =>
      (item instanceof HTMLInputElement ||
        item instanceof HTMLTextAreaElement ||
        item instanceof HTMLSelectElement) &&
      !item.validity.valid,
  );
const problemOf = (item: FormControl) =>
  fieldProblem({
    type: item.type,
    inputMode: item.inputMode,
    min: item instanceof HTMLInputElement ? item.min : '',
    max: item instanceof HTMLInputElement ? item.max : '',
    message: item.validationMessage,
    validity: item.validity,
  });

/** Prima di buttare via ciò che si è scritto. */
function LeaveDialog({
  onStay,
  onLeave,
}: {
  onStay: () => void;
  onLeave: () => void;
}) {
  const stay = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog open onOpenChange={(open) => !open && onStay()}>
      <AlertDialogContent initialFocus={stay}>
        <AlertDialogHeader>
          <AlertDialogTitle>Uscire senza salvare?</AlertDialogTitle>
          <AlertDialogDescription>
            Quello che hai scritto andrà perso.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button type="button" variant="outline" onClick={onLeave}>
            Esci
          </Button>
          <AlertDialogCancel ref={stay} variant="default">
            Continua a scrivere
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Un modulo in una finestra: gli errori restano nella finestra, vicino ai dati. */
export function FormDialog({
  title,
  description,
  submitLabel = 'Salva',
  disabled,
  onSubmit,
  onClose,
  footer,
  hideCancel,
  confirmClose = true,
  children,
}: {
  title: string;
  description?: string;
  submitLabel?: string;
  disabled?: boolean;
  /** Quando non c'è più nulla da annullare: il salvataggio è già avvenuto. */
  hideCancel?: boolean;
  /** `false` se chiudendo non si perde nulla che valga una domanda. */
  confirmClose?: boolean;
  /**
   * Lancia un errore per restare aperta e mostrarlo; restituisce `false` per
   * restare aperta e passare ad altro.
   */
  onSubmit: () => Promise<void | false>;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const isMobile = useIsMobile();
  const popup = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [problems, setProblems] = useState<Problems>({});
  const [leaving, setLeaving] = useState(false);
  const { watch, unsaved } = useUnsaved();
  /** Vero se si può chiudere subito; altrimenti, se serve, lo chiede. */
  const mayClose = () => {
    if (pending) return false;
    if (!confirmClose || !unsaved()) return true;
    setLeaving(true);
    return false;
  };
  const drag = useSheetDrag(popup, { mayClose, onClose });
  /** Il primo campo sbagliato prende il fuoco; gli altri dicono cosa manca. */
  const check = (form: HTMLFormElement) => {
    const wrong = wrongFields(form);
    // Subito a schermo: VoiceOver legge il messaggio insieme al campo.
    flushSync(() => {
      setProblems(
        Object.fromEntries(
          wrong.map((item) => [
            item.id,
            { value: item.value, message: problemOf(item) },
          ]),
        ),
      );
      // Un campo che non è un `TextField` non ha dove scriverlo.
      const mute = wrong.find((item) => !('explains' in item.dataset));
      setError(
        mute &&
          [mute.labels?.[0]?.textContent, problemOf(mute)]
            .filter(Boolean)
            .join(': '),
      );
    });
    wrong[0]?.focus();
    revealField(wrong[0]);
    return !wrong.length;
  };
  const submit = async () => {
    setPending(true);
    setError(undefined);
    try {
      if ((await onSubmit()) === false) setPending(false);
      else onClose();
    } catch (cause) {
      setError((cause as Error).message);
      setPending(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && mayClose() && onClose()}>
      <DialogContent
        ref={popup}
        // Sul telefono la tastiera si apre solo dove serve subito.
        initialFocus={
          isMobile
            ? () =>
                popup.current?.querySelector<HTMLElement>('[data-autofocus]') ??
                popup.current
            : undefined
        }
        className="gap-0 p-0 sm:max-w-lg"
      >
        {/* Titolo e pulsanti restano fermi: scorre solo il contenuto. */}
        <form
          ref={watch}
          // I messaggi li scrive Cash, sotto i campi.
          noValidate
          className="flex max-h-[calc(100dvh-max(2rem,env(safe-area-inset-top)+0.5rem)-var(--keyboard,0px))] min-w-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (check(event.currentTarget)) void submit();
          }}
        >
          <DialogHeader
            className={cn('shrink-0 p-4 pr-14', SHEET_GRIP)}
            {...drag}
          >
            <SheetHandle />
            <DialogTitle className="max-md:text-lg max-md:leading-snug max-md:font-semibold">
              {title}
            </DialogTitle>
            {description ? (
              <DialogDescription>{description}</DialogDescription>
            ) : null}
          </DialogHeader>
          {/* Un punto di margine lascia visibile il contorno dei campi. */}
          <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 content-start gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
            <FieldProblems value={problems}>{children}</FieldProblems>
          </div>
          {error ? (
            <p
              role="alert"
              className="shrink-0 px-4 pb-3 text-sm text-destructive"
            >
              {error}
            </p>
          ) : null}
          <DialogFooter className="m-0 shrink-0 flex-row max-md:rounded-none max-md:bg-popover max-md:pb-[max(1rem,calc(env(safe-area-inset-bottom)-var(--keyboard,0px)))]">
            {footer}
            {hideCancel ? null : (
              <Button
                type="button"
                variant="outline"
                className="max-md:hidden"
                onClick={onClose}
              >
                Annulla
              </Button>
            )}
            <Button
              type="submit"
              className="max-md:min-w-0 max-md:flex-1"
              disabled={pending || disabled}
            >
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
        {leaving ? (
          <LeaveDialog onStay={() => setLeaving(false)} onLeave={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  variant = 'destructive',
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  /** `default` quando la conferma non toglie nulla. */
  variant?: 'default' | 'destructive';
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Annulla</AlertDialogCancel>
          <Button
            variant={variant}
            disabled={pending}
            onClick={() => {
              setPending(true);
              void onConfirm().then(onClose);
            }}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}

export function TextField({
  label,
  description,
  problem,
  onChange,
  ...input
}: {
  label: string;
  description?: string;
  /** Perché questo valore non va: compare sotto il campo quando si salva. */
  problem?: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'date' | 'month' | 'email';
  required?: boolean;
  maxLength?: number;
  min?: string;
  max?: string;
  placeholder?: string;
  inputMode?: 'decimal';
  autoFocus?: boolean;
  disabled?: boolean;
  /** Classi del campo, non del riquadro. */
  className?: string;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.setCustomValidity(problem ?? ''), [problem]);
  const found = useContext(FieldProblems)[id];
  const wrong = found?.value === input.value ? found.message : undefined;
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        ref={field}
        id={id}
        autoComplete="off"
        data-autofocus={input.autoFocus || undefined}
        data-explains=""
        aria-invalid={wrong ? true : undefined}
        aria-describedby={
          [wrong && `${id}-problem`, description && `${id}-description`]
            .filter(Boolean)
            .join(' ') || undefined
        }
        {...input}
        onChange={(event) => onChange(event.target.value)}
      />
      {wrong ? (
        <p id={`${id}-problem`} className="text-sm text-destructive">
          {wrong}
        </p>
      ) : null}
      {description ? (
        <FieldDescription id={`${id}-description`}>
          {description}
        </FieldDescription>
      ) : null}
    </Field>
  );
}

/** Testo libero, per ricordarsi che cos'è. */
export function NotesField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Note (facoltative)</FieldLabel>
      <Textarea
        id={id}
        value={value}
        maxLength={1000}
        placeholder="Che cos’è, per chi, perché…"
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

export function ChoiceField({
  label,
  description,
  options,
  value,
  onChange,
}: {
  label: string;
  description?: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <SelectField
        id={id}
        className="w-full"
        options={options}
        value={value}
        onValueChange={onChange}
      />
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  );
}

/** Poche alternative sempre in vista: un tocco invece di un menu. */
/**
 * Con le scritte molto ingrandite (i limiti sono in `rem`, quindi le seguono)
 * i numeri di `StatGroup` stanno uno sotto l'altro, interi e dentro il riquadro.
 */
export function RoomyStats({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="@container min-w-0">
      <div
        className={cn(
          '@max-[15rem]:[&_[role=group]>div]:grid-cols-1 @max-[15rem]:[&_[role=group]>div>div]:col-span-1 @max-[15rem]:[&_[role=group]>div>div>p]:text-[10cqw] @max-[15rem]:[&_[role=group]>div>div>p]:whitespace-nowrap',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  hideLabel,
  options,
  value,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <Field role="radiogroup" aria-labelledby={id}>
      <span
        id={id}
        className={cn(
          'text-sm leading-snug font-medium',
          hideLabel && 'sr-only',
        )}
      >
        {label}
      </span>
      <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-muted p-1 md:h-8 md:p-0.5">
        {options.map((option) => (
          <label
            key={option.value}
            className="grid cursor-pointer min-w-0 place-items-center rounded-md px-1 text-[min(0.875rem,5vw)] font-medium text-muted-foreground transition-colors select-none has-checked:bg-background has-checked:text-foreground has-checked:shadow-xs has-focus-visible:ring-2 has-focus-visible:ring-ring max-md:h-[2.75rem] dark:has-checked:bg-secondary"
          >
            <input
              type="radio"
              name={id}
              className="sr-only"
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span className="max-w-full truncate">{option.label}</span>
          </label>
        ))}
      </div>
    </Field>
  );
}

/** I conti attivi; `include` tiene visibile quello già scelto anche se archiviato. */
export function useAccountOptions(include?: string) {
  return useStore()
    .accounts.filter((item) => !item.archived || item.id === include)
    .map((item) => ({ value: item.id, label: item.name }));
}

export function useMemberOptions(none: string) {
  return [
    { value: '', label: none },
    // I figli in fondo: di solito paga un adulto.
    ...[...useStore().members]
      .sort((a, b) => Number(a.child) - Number(b.child))
      .map((item) => ({ value: item.id, label: item.name })),
  ];
}

/** Categorie principali, ognuna seguita dalle sue sottocategorie. */
export function useCategoryOptions(none?: string) {
  const { categories } = useStore();
  return [
    ...(none === undefined ? [] : [{ value: '', label: none }]),
    ...categoryTree(categories).flatMap((parent) => [
      { value: parent.id, label: parent.name },
      ...parent.children.map((child) => ({
        value: child.id,
        label: `${parent.name} › ${child.name}`,
      })),
    ]),
  ];
}

export function CategoryField({
  label = 'Categoria',
  value,
  onChange,
  none = 'Senza categoria',
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  none?: string;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <CategorySelect
        id={id}
        options={useCategoryOptions(none)}
        value={value}
        onValueChange={onChange}
      />
    </Field>
  );
}

export function MonthPicker() {
  const { month, setPeriod } = useStore();
  return (
    <div className="flex items-center gap-1 max-md:w-full max-md:justify-between max-md:rounded-xl max-md:bg-muted/60">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Mese precedente"
        onClick={() => setPeriod(shiftMonth(month, -1))}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      {/* Con il testo ingrandito va a capo, invece di spingere fuori la freccia. */}
      <span
        className="min-w-0 flex-1 text-center text-sm font-medium max-md:text-base max-md:leading-tight md:min-w-32"
        aria-live="polite"
      >
        {monthIt(month)}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Mese successivo"
        onClick={() => setPeriod(shiftMonth(month, 1))}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Gli anni con movimenti, più quello corrente e quello scelto. */
export function YearPicker({ onPick }: { onPick?: (year: string) => void }) {
  const { years, year, month, setPeriod } = useStore();
  const options = [...new Set([...years, year, new Date().getFullYear()])]
    .sort((a, b) => b - a)
    .map((value) => ({ value: String(value), label: String(value) }));
  return (
    <SelectField
      aria-label="Anno"
      className="w-full min-w-24"
      options={options}
      value={year}
      onValueChange={(value) => {
        setPeriod(`${value}${month.slice(4)}`);
        onPick?.(value);
      }}
    />
  );
}

/** Lo spazio delle azioni nell'intestazione del telefono. */
export const HeaderSlot = createContext<HTMLElement | null>(null);

/**
 * Titolo, filtri e azioni della sezione. Sul telefono il titolo sta
 * nell'intestazione fissa, con «+» se l'unica azione è aggiungere, altrimenti
 * con il menu «…».
 */
export function PageHeader({
  title,
  actions = [],
  children,
}: {
  title: string;
  actions?: Action[];
  children?: ReactNode;
}) {
  const isMobile = useIsMobile();
  const slot = useContext(HeaderSlot);
  const [menu, setMenu] = useState(false);
  if (!isMobile)
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {children}
          {actions.map(({ label, icon: Icon, ...action }) => (
            <Button key={label} variant="outline" {...action}>
              <Icon aria-hidden="true" />
              {label}
            </Button>
          ))}
        </div>
      </div>
    );
  // Da sola un'icona si capisce solo se è «+»: il resto sta in un menu, con le
  // parole.
  const add =
    actions.length === 1 && actions[0]!.icon === Plus ? actions[0] : undefined;
  const Icon = add ? Plus : Ellipsis;
  return (
    <>
      {children}
      {actions.length && slot
        ? createPortal(
            <Button
              variant="ghost"
              size="icon"
              aria-label={add ? add.label : 'Altre azioni'}
              aria-haspopup={add ? undefined : 'dialog'}
              disabled={add?.disabled}
              onClick={add ? add.onClick : () => setMenu(true)}
            >
              <Icon aria-hidden="true" className="size-5" />
            </Button>,
            slot,
          )
        : null}
      {menu ? (
        <ActionSheet
          title={title}
          actions={actions}
          onClose={() => setMenu(false)}
        />
      ) : null}
    </>
  );
}
