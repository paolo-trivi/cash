import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { localDate } from '@domain/dates';
import {
  parsePeriod,
  periodBetween,
  periodRange,
  quickPeriods,
  shiftPeriod,
} from '@domain/periods';
import { FormDialog, TextField } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { periodIt } from '@/lib/format';
import { useStore } from '@/lib/store';

function PeriodDialog({ onClose }: { onClose: () => void }) {
  const { period, setPeriod } = useStore();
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

/** Le frecce passano al periodo vicino; un tocco sul nome apre le altre scelte. */
export function PeriodPicker() {
  const { period, setPeriod } = useStore();
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="flex items-center gap-1 max-md:w-full max-md:justify-between max-md:rounded-xl max-md:bg-muted/60">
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
        className="min-w-32 max-md:min-w-0 max-md:flex-1 max-md:text-base"
        onClick={() => setChoosing(true)}
      >
        <span className="sr-only">Periodo: </span>
        <span aria-live="polite">{periodIt(period)}</span>
        <CalendarDays aria-hidden="true" className="text-muted-foreground" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Periodo successivo"
        onClick={() => setPeriod(shiftPeriod(period, 1))}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
      {choosing ? <PeriodDialog onClose={() => setChoosing(false)} /> : null}
    </div>
  );
}
