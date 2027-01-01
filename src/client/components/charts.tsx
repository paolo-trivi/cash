import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cn } from 'cn';
import { eur } from '@domain/money';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  axisEuro,
  monthIt,
  monthLetter,
  monthShort,
  monthYear,
} from '@/lib/format';

export interface Series {
  key: string;
  label: string;
  color: string;
}

/** Colonne per mese. Con due serie c'è la legenda; i valori esatti sono nella tabella. */
export function MonthlyBars({
  data,
  series,
  label,
}: {
  data: ({ month: string } & Record<string, number | string>)[];
  series: Series[];
  label: string;
}) {
  const isMobile = useIsMobile();
  // Su più di un anno lo stesso mese torna: serve l'anno, e non c'è posto per tutti.
  const long = data.length > 12;
  return (
    <figure aria-label={label} className="min-w-0">
      {series.length > 1 ? (
        <figcaption className="mb-2 flex gap-4 text-xs text-muted-foreground">
          {series.map((item) => (
            <span key={item.key} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-2.5 rounded-xs"
                style={{ background: item.color }}
              />
              {item.label}
            </span>
          ))}
        </figcaption>
      ) : null}
      <div className="h-60 w-full text-xs max-md:h-52">
        <ResponsiveContainer initialDimension={{ width: 320, height: 240 }}>
          <BarChart
            data={data}
            barGap={2}
            margin={{ top: 8, right: 0, left: 0, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="month"
              tickFormatter={
                long ? monthYear : isMobile ? monthLetter : monthShort
              }
              interval={isMobile && !long ? 0 : undefined}
              tickLine={false}
              axisLine={{ stroke: 'var(--border)' }}
              tick={{ fill: 'var(--color-muted-foreground)' }}
            />
            <YAxis
              tickFormatter={axisEuro}
              tickLine={false}
              axisLine={false}
              width={isMobile ? 58 : 64}
              tick={{ fill: 'var(--color-muted-foreground)' }}
            />
            <Tooltip
              cursor={{ fill: 'var(--muted)' }}
              isAnimationActive={false}
              content={({ active, payload, label: month }) =>
                active && payload.length ? (
                  <div className="rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-md">
                    <p className="mb-1 font-medium">{monthIt(String(month))}</p>
                    {payload.map((item) => (
                      <p
                        key={String(item.dataKey)}
                        className="flex items-center gap-2"
                      >
                        <span
                          aria-hidden="true"
                          className="size-2 rounded-xs"
                          style={{ background: item.color }}
                        />
                        <span className="text-muted-foreground">
                          {item.name}
                        </span>
                        <span className="ml-auto pl-3 font-medium tabular-nums">
                          {eur(Number(item.value))}
                        </span>
                      </p>
                    ))}
                  </div>
                ) : null
              }
            />
            {series.map((item) => (
              <Bar
                key={item.key}
                dataKey={item.key}
                name={item.label}
                fill={item.color}
                maxBarSize={24}
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

/** Barra orizzontale della quota sul massimo. */
export function ShareBar({
  value,
  max,
  className,
}: {
  value: number;
  max: number;
  className?: string;
}) {
  return (
    <span aria-hidden="true" className="block h-1.5 rounded-full bg-muted">
      <span
        className={cn('block h-full rounded-full bg-expense', className)}
        style={{
          width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`,
        }}
      />
    </span>
  );
}
