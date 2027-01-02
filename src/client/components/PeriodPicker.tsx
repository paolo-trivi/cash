import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { localDate } from '@domain/dates';
import {
  parsePeriod,
  type Period,
  periodBetween,
  periodRange,
  quickPeriods,
  shiftPeriod,
} from '@domain/periods';
import { FormDialog, TextField } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { periodIt } from '@/lib/format';
import { useStore } from '@/lib/store';

interface Choice {
  period: Period;
  setPeriod: (period: Period) => void;
}

function PeriodDialog({
  period,
  setPeriod,
  onClose,
}: Choice & { onClose: () => void }) {
  const [{ from, to }, setRange] = useState(() => periodRange(period));
  return (
    <FormDialog
      title="Scegli il periodo"
      submitLabel="Mostra"
      confirmClose={false}
      onSubmit={() => {
        if (!parsePeriod(`${from}_${to}`))
          return Promise.reject(
            new Error('La data finale viene prima di quella iniziale.'),
          );
        setPeriod(periodBetween({ from, to }));
        return Promise.resolve();
      }}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {quickPeriods(localDate()).map(({ label, value }) => (
          <Button
            key={label}
            type="button"
            variant={value === period ? 'secondary' : 'outline'}
            aria-pressed={value === period}
            onClick={() => {
              setPeriod(value);
              onClose();
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Dal"
          type="date"
          required
          value={from}
          onChange={(value) => setRange({ from: value, to })}
        />
        <TextField
          label="Al"
          type="date"
          required
          value={to}
          onChange={(value) => setRange({ from, to: value })}
        />
      </div>
    </FormDialog>
  );
}

/**
 * Le frecce passano al periodo vicino; un tocco sul nome apre le altre scelte.
 * Senza `choice` sceglie il periodo della Panoramica.
 */
export function PeriodPicker({
  choice,
  name = periodIt,
}: {
  choice?: Choice;
  /** Come si chiama il periodo sul pulsante. */
  name?: (period: Period) => string;
}) {
  const store = useStore();
  const { period, setPeriod } = choice ?? store;
  const [choosing, setChoosing] = useState(false);
  const label = name(period);
  return (
    <div className="flex items-center gap-1 max-md:@container max-md:w-full max-md:justify-between max-md:gap-0 max-md:rounded-lg max-md:border max-md:bg-card">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Periodo precedente"
        onClick={() => setPeriod(shiftPeriod(period, -1))}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        aria-haspopup="dialog"
        className="min-w-32 max-md:min-w-0 max-md:flex-1 max-md:px-0 max-md:text-[0.9375rem]"
        onClick={() => setChoosing(true)}
      >
        <span className="sr-only">Periodo: </span>
        {/* Sul telefono due date lunghe vanno su due righe, una per riga. */}
        <span
          aria-live="polite"
          className={cn(
            'max-md:min-w-0 max-md:leading-tight max-md:whitespace-normal',
            label.length > 16 && 'max-md:text-xs',
          )}
        >
          {label.includes('–')
            ? label.replaceAll(' ', '\u00a0').replace('–\u00a0', '– ')
            : label}
        </span>
        {/* Dove è stretto, o con il testo grande, il posto è del mese. */}
        <CalendarDays
          aria-hidden="true"
          className="text-muted-foreground max-md:@max-[14rem]:hidden"
        />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Periodo successivo"
        onClick={() => setPeriod(shiftPeriod(period, 1))}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
      {choosing ? (
        <PeriodDialog
          period={period}
          setPeriod={setPeriod}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </div>
  );
}
