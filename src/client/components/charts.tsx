import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cn } from 'cn';
import { useAmountsHidden, useEuroText } from '@/components/Amount';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  axisEuro,
  dateIt,
  dayMonth,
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
  const hidden = useAmountsHidden();
  const euro = useEuroText();
  const below = data.some((row) =>
    series.some((item) => Number(row[item.key]) < 0),
  );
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
            {/* Un mese con più rimborsi che spese scende sotto lo zero. */}
            {below ? (
              <ReferenceLine y={0} stroke="var(--color-muted-foreground)" />
            ) : null}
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
              tickFormatter={(cents: number) =>
                hidden ? '·:-=' : axisEuro(cents)
              }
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
                          {euro(Number(item.value))}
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

export interface TrendPoint {
  date: string;
  value: number;
  /** Righe in più nel dettaglio del giorno. */
  details?: [label: string, cents: number][];
  note?: string;
}

const dayNumber = (date: string) => Date.parse(date) / 86_400_000;
const dayDate = (day: number) =>
  new Date(day * 86_400_000).toISOString().slice(0, 10);

/**
 * Un valore nel tempo. Il tratto prima di `solidFrom` è tratteggiato: lì una
 * parte è stimata o ricostruita.
 */
export function TrendLine({
  points,
  label,
  solidFrom = '',
  reference,
}: {
  points: TrendPoint[];
  label: string;
  solidFrom?: string;
  /** Una linea orizzontale di confronto, con il suo nome. */
  reference?: { label: string; value: number } | undefined;
}) {
  const isMobile = useIsMobile();
  const hidden = useAmountsHidden();
  const euro = useEuroText();
  // Un solo punto pieno non fa una linea: il tratteggio arriva fino a lui.
  const data = points.map((point, index) => ({
    ...point,
    day: dayNumber(point.date),
    solid: point.date >= solidFrom ? point.value : null,
    dashed:
      point.date < solidFrom || (points[index - 1]?.date ?? '9') < solidFrom
        ? point.value
        : null,
  }));
  const first = points[0]!.date;
  const last = points.at(-1)!.date;
  const years = dayNumber(last) - dayNumber(first) > 366;
  const values = points.map((point) => point.value);
  if (reference) values.push(reference.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // Con valori quasi fermi la scala non deve ingigantire pochi euro.
  const room = Math.max((high - low) * 0.08, Math.abs(high) * 0.01, 100);
  const dot = data.length === 1 ? { r: 4 } : false;
  const line = {
    type: 'linear',
    stroke: 'var(--income)',
    strokeWidth: 2,
    isAnimationActive: false,
  } as const;
  return (
    <figure aria-label={label} className="min-w-0">
      <div className="h-60 w-full text-xs max-md:h-52">
        <ResponsiveContainer initialDimension={{ width: 320, height: 240 }}>
          <LineChart
            data={data}
            margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="day"
              type="number"
              domain={['dataMin', 'dataMax']}
              tickCount={isMobile ? 3 : 6}
              minTickGap={24}
              allowDecimals={false}
              tickFormatter={(day: number) => {
                const date = dayDate(day);
                return years ? monthYear(date.slice(0, 7)) : dayMonth(date);
              }}
              tickLine={false}
              axisLine={{ stroke: 'var(--border)' }}
              tick={{ fill: 'var(--color-muted-foreground)' }}
            />
            <YAxis
              domain={[low - room, high + room]}
              // Con uno spazio normale il segno dell'euro andrebbe a capo.
              tickFormatter={(cents: number) =>
                hidden ? '·:-=' : axisEuro(cents).replace(' ', '\u00a0')
              }
              tickLine={false}
              axisLine={false}
              width={isMobile ? 62 : 68}
              tick={{ fill: 'var(--color-muted-foreground)' }}
            />
            <Tooltip
              cursor={{ stroke: 'var(--color-muted-foreground)' }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as TrendPoint | undefined;
                return active && point ? (
                  <div className="rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-md">
                    <p className="text-muted-foreground">
                      {dateIt(point.date)}
                    </p>
                    <p className="text-sm font-semibold tabular-nums">
                      {euro(point.value)}
                    </p>
                    {point.details?.map(([name, cents]) => (
                      <p key={name} className="flex gap-3">
                        <span className="text-muted-foreground">{name}</span>
                        <span className="ml-auto tabular-nums">
                          {euro(cents)}
                        </span>
                      </p>
                    ))}
                    {point.note ? (
                      <p className="text-muted-foreground">{point.note}</p>
                    ) : null}
                  </div>
                ) : null;
              }}
            />
            {reference ? (
              <ReferenceLine
                y={reference.value}
                stroke="var(--color-muted-foreground)"
                label={{
                  value: reference.label,
                  position: 'insideBottomRight',
                  fill: 'var(--color-muted-foreground)',
                }}
              />
            ) : null}
            <Line
              {...line}
              dataKey="dashed"
              strokeDasharray="4 4"
              dot={false}
            />
            <Line {...line} dataKey="solid" dot={dot} />
          </LineChart>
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
          // Un rimborso più alto della spesa dà un valore negativo: barra vuota.
          width: `${max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0}%`,
        }}
      />
    </span>
  );
}
