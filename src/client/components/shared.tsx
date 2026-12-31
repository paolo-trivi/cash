import { useId, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import { shiftMonth } from '@domain/dates';
import { categoryTree } from '@domain/summary';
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
import { SearchableSelect, SelectField } from '@/components/ui/selection-field';
import { monthIt } from '@/lib/format';
import { useStore } from '@/lib/store';

/** Un modulo in una finestra: gli errori restano nella finestra, vicino ai dati. */
export function FormDialog({
  title,
  description,
  submitLabel = 'Salva',
  disabled,
  onSubmit,
  onClose,
  footer,
  children,
}: {
  title: string;
  description?: string;
  submitLabel?: string;
  disabled?: boolean;
  /** Lancia un errore per restare aperta e mostrarlo. */
  onSubmit: () => Promise<void>;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async () => {
    setPending(true);
    setError(undefined);
    try {
      await onSubmit();
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
      setPending(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? (
              <DialogDescription>{description}</DialogDescription>
            ) : null}
          </DialogHeader>
          {children}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            {footer}
            <Button type="button" variant="outline" onClick={onClose}>
              Annulla
            </Button>
            <Button type="submit" disabled={pending || disabled}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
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
            variant="destructive"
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
  onChange,
  ...input
}: {
  label: string;
  description?: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'date' | 'month';
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
  inputMode?: 'decimal';
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        autoComplete="off"
        {...input}
        onChange={(event) => onChange(event.target.value)}
      />
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  );
}

export function ChoiceField({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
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
    ...useStore().members.map((item) => ({ value: item.id, label: item.name })),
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
      <SearchableSelect
        id={id}
        options={useCategoryOptions(none)}
        value={value}
        onValueChange={onChange}
      />
    </Field>
  );
}

export function MonthPicker() {
  const { month, setMonth } = useStore();
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Mese precedente"
        onClick={() => setMonth(shiftMonth(month, -1))}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <span
        className="min-w-32 text-center text-sm font-medium"
        aria-live="polite"
      >
        {monthIt(month)}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Mese successivo"
        onClick={() => setMonth(shiftMonth(month, 1))}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Gli anni con movimenti, più quello corrente e quello scelto. */
export function YearPicker() {
  const { years, year, month, setMonth } = useStore();
  const options = [...new Set([...years, year, new Date().getFullYear()])]
    .sort((a, b) => b - a)
    .map((value) => ({ value: String(value), label: String(value) }));
  return (
    <SelectField
      aria-label="Anno"
      className="w-full"
      options={options}
      value={year}
      onValueChange={(value) => setMonth(`${value}${month.slice(4)}`)}
    />
  );
}

export const PageHeader = ({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </div>
);
