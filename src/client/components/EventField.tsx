import { TextField } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { useStore } from '@/lib/store';

/** Il nome dell'evento, con quelli già usati a portata di dito. */
export function EventField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { events } = useStore();
  const others = events.filter((item) => item.name !== value).slice(0, 4);
  return (
    <div className="grid gap-2">
      <TextField
        label="Evento (facoltativo)"
        description="Unisce le spese della stessa occasione, anche di mesi e conti diversi."
        value={value}
        onChange={onChange}
        maxLength={80}
        placeholder="Trasloco, matrimonio, auto nuova…"
      />
      {others.length ? (
        <div className="flex flex-wrap gap-2">
          {others.map(({ name }) => (
            <Button
              key={name}
              type="button"
              size="xs"
              variant="secondary"
              className="max-w-full rounded-full max-md:h-[2.75rem]"
              onClick={() => onChange(name)}
            >
              <span className="truncate">{name}</span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
