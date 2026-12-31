import { useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cn } from 'cn';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/ui/button';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import {
  matchesSelection,
  SearchableSelect,
  type SelectionOption,
} from '@/components/ui/selection-field';
import { useIsMobile } from '@/hooks/use-mobile';
import { CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

interface Props {
  options: SelectionOption[];
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  size?: 'sm' | 'default';
  'aria-label'?: string;
}

/** Al computer un menu con ricerca; sul telefono un pannello con le icone. */
export function CategorySelect(props: Props) {
  return useIsMobile() ? (
    <CategorySheet {...props} />
  ) : (
    <SearchableSelect {...props} />
  );
}

function CategorySheet({
  options,
  value,
  onValueChange,
  id,
  size,
  'aria-label': label,
}: Props) {
  const { categories } = useStore();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const known = new Map(categories.map((item) => [item.id, item]));
  const selected = options.find((option) => option.value === value);
  const shown = options.filter((option) => matchesSelection(option, query));
  const close = () => {
    setOpen(false);
    setQuery('');
  };
  return (
    <>
      <Button
        id={id}
        type="button"
        variant="outline"
        size={size}
        aria-haspopup="dialog"
        aria-label={label ? `${label}: ${selected?.label ?? ''}` : undefined}
        className="w-full min-w-0 justify-between px-3 font-normal"
        onClick={() => setOpen(true)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {known.has(value) ? (
            <CategoryTile categories={categories} id={value} />
          ) : null}
          <span className="truncate">{selected?.label}</span>
        </span>
        <ChevronDown aria-hidden="true" className="text-muted-foreground" />
      </Button>
      {open ? (
        <BottomSheet title={label ?? 'Categoria'} onClose={close}>
          <InputGroup className="sticky top-0 z-10 mb-2 bg-popover dark:bg-popover">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="Cerca una categoria"
              placeholder="Cerca…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </InputGroup>
          {/* Altezza fissa: il pannello non salta mentre si cerca. */}
          <ul className="-mx-4 h-[60dvh]">
            {shown.map((option) => {
              const category = known.get(option.value);
              const nested = Boolean(category?.parentId) && !query;
              return (
                <li key={option.value}>
                  <button
                    type="button"
                    aria-pressed={option.value === value}
                    className={cn(
                      'flex min-h-12 w-full items-center gap-3 px-4 py-1.5 text-left outline-none focus-visible:bg-muted active:bg-muted',
                      nested && 'pl-14 text-muted-foreground',
                      option.value === value && 'font-medium text-foreground',
                    )}
                    onClick={() => {
                      close();
                      onValueChange(option.value);
                    }}
                  >
                    {category && !nested ? (
                      <CategoryTile
                        categories={categories}
                        id={category.id}
                        className="size-8"
                      />
                    ) : null}
                    <span className="min-w-0 flex-1">
                      {nested ? category!.name : option.label}
                    </span>
                    {option.value === value ? (
                      <Check aria-hidden="true" className="size-5" />
                    ) : null}
                  </button>
                </li>
              );
            })}
            {shown.length ? null : (
              <li className="px-4 py-3 text-muted-foreground">
                Nessuna categoria corrisponde alla ricerca.
              </li>
            )}
          </ul>
        </BottomSheet>
      ) : null}
    </>
  );
}
