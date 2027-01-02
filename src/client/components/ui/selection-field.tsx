import { useState, type ComponentProps } from 'react';
import { ChevronDown, Pencil } from 'lucide-react';
import { cn } from 'cn';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from './button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
  ComboboxGroup,
  ComboboxLabel,
  ComboboxCollection,
} from './combobox';

export type SelectionOption = {
  value: string;
  label: string | number;
  searchText?: string;
  disabled?: boolean;
  group?: string;
};
type SelectionProps = Pick<
  ComponentProps<typeof SelectTrigger>,
  | 'id'
  | 'className'
  | 'disabled'
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-describedby'
  | 'aria-invalid'
  | 'size'
> & {
  options: SelectionOption[];
  value?: string | number;
  defaultValue?: string;
  name?: string;
  required?: boolean;
  readOnly?: boolean;
  onValueChange?: (value: string) => void;
};

export function SelectField({
  options,
  value,
  defaultValue,
  name,
  required,
  readOnly,
  disabled,
  onValueChange,
  size,
  ...triggerProps
}: SelectionProps) {
  // Sul telefono si usa il menu del sistema, più comodo e già accessibile.
  if (useIsMobile()) {
    const { className, ...rest } = triggerProps;
    return (
      <span className={cn('relative inline-flex min-w-0', className)}>
        <select
          {...rest}
          name={name}
          required={required}
          disabled={disabled || readOnly}
          value={value === undefined ? undefined : String(value)}
          defaultValue={defaultValue}
          onChange={(event) => onValueChange?.(event.target.value)}
          // Mai sotto i 16 px: iPhone ingrandirebbe la pagina.
          className="h-[2.75rem] w-full min-w-0 appearance-none truncate rounded-lg border border-input bg-transparent pr-9 pl-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
        >
          {options.map((option) => (
            <option
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              className="bg-popover text-popover-foreground"
            >
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
      </span>
    );
  }
  return (
    <Select
      items={options}
      value={value === undefined ? undefined : String(value)}
      defaultValue={defaultValue}
      name={name}
      required={required}
      readOnly={readOnly}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange?.(next);
      }}
    >
      <SelectTrigger
        {...triggerProps}
        size={size}
        className={cn('min-w-0', triggerProps.className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function matchesSelection(option: SelectionOption, query: string) {
  const normalize = (text: string) =>
    text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('it');
  const label = normalize(`${option.label} ${option.searchText ?? ''}`);
  return normalize(query)
    .trim()
    .split(/\s+/)
    .every((term) => label.includes(term));
}

export function SearchableSelect({
  options,
  value,
  name,
  required,
  readOnly,
  disabled,
  onValueChange,
  onEditOption,
  size,
  ...triggerProps
}: Omit<SelectionProps, 'defaultValue'> & {
  onEditOption?: (option: SelectionOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const groups = options.some((option) => option.group)
    ? [...new Set(options.map((option) => option.group ?? ''))].map(
        (label) => ({
          label,
          items: options.filter((option) => (option.group ?? '') === label),
        }),
      )
    : undefined;
  const renderOption = (option: SelectionOption) => {
    const item = (
      <ComboboxItem
        key={option.value}
        value={option}
        disabled={option.disabled}
      >
        {option.label}
      </ComboboxItem>
    );
    return onEditOption && option.value ? (
      <div key={option.value} className="flex items-center gap-1">
        {item}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label={`Modifica ${option.label}`}
          title="Modifica"
          disabled={disabled || readOnly || option.disabled}
          onClick={() => {
            setOpen(false);
            onEditOption(option);
          }}
        >
          <Pencil />
        </Button>
      </div>
    ) : (
      item
    );
  };
  return (
    <Combobox<SelectionOption>
      open={open}
      onOpenChange={setOpen}
      items={groups ?? options}
      value={options.find((option) => option.value === String(value)) ?? null}
      name={name}
      required={required}
      readOnly={readOnly}
      disabled={disabled}
      autoHighlight
      filter={matchesSelection}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={(option) => String(option.label)}
      itemToStringValue={(option) => option.value}
      onValueChange={(option) => {
        if (option !== null) onValueChange?.(option.value);
      }}
    >
      <ComboboxTrigger
        render={
          <Button variant="outline" size={size === 'sm' ? 'sm' : 'default'} />
        }
        {...triggerProps}
        className={cn(
          'w-full min-w-0 justify-between font-normal',
          triggerProps.className,
        )}
      >
        <span className="min-w-0 flex-1 truncate text-left">
          <ComboboxValue />
        </span>
      </ComboboxTrigger>
      <ComboboxContent>
        <ComboboxInput
          showTrigger={false}
          aria-label="Cerca opzioni"
          placeholder="Cerca…"
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
        <ComboboxEmpty>Nessuna opzione corrisponde alla ricerca.</ComboboxEmpty>
        {groups ? (
          <ComboboxList>
            {(group: { label: string; items: SelectionOption[] }) => (
              <ComboboxGroup key={group.label} items={group.items}>
                {group.label ? (
                  <ComboboxLabel>{group.label}</ComboboxLabel>
                ) : null}
                <ComboboxCollection>{renderOption}</ComboboxCollection>
              </ComboboxGroup>
            )}
          </ComboboxList>
        ) : (
          <ComboboxList>{renderOption}</ComboboxList>
        )}
      </ComboboxContent>
    </Combobox>
  );
}
