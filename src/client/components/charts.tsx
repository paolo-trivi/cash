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
import {
  axisTicks,
  chartSummary,
  dateTicks,
  monthInText,
  yearMarks,
} from '@/lib/charts';

export interface Series {
  key: string;
  label: string;
  color: string;
}

export const FLOW_SERIES: Series[] = [
  { key: 'income', label: 'Entrate', color: 'var(--income)' },
  { key: 'expense', label: 'Uscite', color: 'var(--expense)' },
];

/** I numeri dell'asse, tondi e tutti nello stesso formato. */
function useAxis(low: number, high: number) {
  const hidden = useAmountsHidden();
  const ticks = axisTicks(low, high);
  return {
    ticks,
    domain: [ticks[0]!, ticks.at(-1)!],
    interval: 0,
    tickFormatter: (cents: number) => (hidden ? '·:-=' : axisEuro(cents)),
    tickLine: false,
    axisLine: false,
    width: 'auto',
    tick: { fill: 'var(--color-muted-foreground)' },
  } as const;
}

/** Il grafico a parole: il disegno, per chi ascolta la pagina, non c'è. */
function Spoken({ lines }: { lines: string[] }) {
  const hidden = useAmountsHidden();
  return (
    <p className="sr-only">
      {hidden ? 'Gli importi sono nascosti.' : lines.join(' ')}
    </p>
  );
}

/** Il mese e, dove cambia, l'anno. */
function MonthTick({
  x,
  y,
  month,
  year,
  text,
}: {
  x: number | string;
  y: number | string;
  month: string;
  year: string | undefined;
  text: (month: string) => string;
}) {
  return (
    <text x={x} y={y} textAnchor="middle" fill="var(--color-muted-foreground)">
      <tspan x={x} dy="0.71em">
        {text(month)}
      </tspan>
      {year ? (
        <tspan x={x} dy="1.25em">
          {year}
        </tspan>
      ) : null}
    </text>
  );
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
  const euro = useEuroText();
  const values = data.flatMap((row) =>
    series.map((item) => Number(row[item.key])),
  );
  const low = Math.min(0, ...values);
  const axis = useAxis(low, Math.max(0, ...values));
  const years = yearMarks(long ? [] : data.map((row) => row.month));
  const monthText = long
    ? monthYear
    : isMobile && data.length > 6
      ? monthLetter
      : monthShort;
  return (
    <figure aria-label={label} className="min-w-0">
      <Spoken
        lines={series.map((item) => {
          const text = chartSummary(
            data.map((row) => ({
              when: monthInText(row.month),
              value: Number(row[item.key]),
            })),
            euro,
          );
          return series.length > 1 ? `${item.label}. ${text}` : text;
        })}
      />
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
      <div aria-hidden="true" className="h-60 w-full text-xs max-md:h-52">
        <ResponsiveContainer initialDimension={{ width: 320, height: 240 }}>
          <BarChart
            // Senza, il disegno si prende il fuoco del Tab e non ha un nome.
            accessibilityLayer={false}
            data={data}
            barGap={2}
            // Sotto l'ultima colonna, a volte, c'è l'anno: più largo di lei.
            margin={{ top: 8, right: years.size ? 6 : 0, left: 0, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            {/* Un mese con più rimborsi che spese scende sotto lo zero. */}
            {low < 0 ? (
              <ReferenceLine y={0} stroke="var(--color-muted-foreground)" />
            ) : null}
            <XAxis
              dataKey="month"
              tickFormatter={monthText}
              interval={long ? undefined : 0}
              height={years.size ? 40 : 30}
              tickLine={false}
              axisLine={{ stroke: 'var(--border)' }}
              tick={({ x, y, payload }) => {
                const month = String(payload.value);
                return (
                  <MonthTick
                    x={x}
                    y={y}
                    month={month}
                    year={years.get(month)}
                    text={monthText}
                  />
                );
              }}
            />
            <YAxis {...axis} />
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
  const dates = dateTicks(first, last, isMobile ? 4 : 7);
  const byMonth = dates.length > 1 && dates.every((date) => /-01$/.test(date));
  const dateText = !byMonth
    ? dayMonth
    : (date: string) =>
        (first.slice(0, 4) === last.slice(0, 4) ? monthShort : monthYear)(
          date.slice(0, 7),
        );
  const values = points.map((point) => point.value);
  if (reference) values.push(reference.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // Con valori quasi fermi la scala non deve ingigantire pochi euro.
  const room = Math.max((high - low) * 0.08, Math.abs(high) * 0.01, 100);
  const axis = useAxis(low - room, high + room);
  const dot = data.length === 1 ? { r: 4 } : false;
  const line = {
    type: 'linear',
    stroke: 'var(--income)',
    strokeWidth: 2,
    isAnimationActive: false,
  } as const;
  return (
    <figure aria-label={label} className="min-w-0">
      <Spoken
        lines={[
          chartSummary(
            points.map((point) => ({
              when: dateIt(point.date),
              value: point.value,
            })),
            euro,
          ),
          ...(reference
            ? [`${reference.label}: ${euro(reference.value)}.`]
            : []),
        ]}
      />
      <div aria-hidden="true" className="h-60 w-full text-xs max-md:h-52">
        <ResponsiveContainer initialDimension={{ width: 320, height: 240 }}>
          <LineChart
            accessibilityLayer={false}
            data={data}
            // A destra c'è posto per metà dell'ultima data.
            margin={{ top: 8, right: 20, left: 0, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="day"
              type="number"
              domain={['dataMin', 'dataMax']}
              ticks={dates.map(dayNumber)}
              interval={0}
              tickFormatter={(day: number) => dateText(dayDate(day))}
              tickLine={false}
              axisLine={{ stroke: 'var(--border)' }}
              tick={{ fill: 'var(--color-muted-foreground)' }}
            />
            <YAxis {...axis} />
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
