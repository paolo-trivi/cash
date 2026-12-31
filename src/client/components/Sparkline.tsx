import { useId } from 'react';
import { cn } from 'cn';

const WIDTH = 100;
const HEIGHT = 30;

/** Linea di tendenza decorativa: i numeri esatti stanno nel testo accanto. */
export function Sparkline({
  values,
  className,
}: {
  values: number[];
  className?: string;
}) {
  const id = useId();
  const max = Math.max(...values);
  if (values.length < 2 || max <= 0) return null;
  const points = values.map(
    (value, index) =>
      `${((index / (values.length - 1)) * WIDTH).toFixed(2)} ${(HEIGHT - 1 - (value / max) * (HEIGHT - 3)).toFixed(2)}`,
  );
  const line = `M${points.join('L')}`;
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className={cn('block h-9 w-full text-primary', className)}
    >
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="currentColor" stopOpacity="0.35" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </linearGradient>
      <path d={`${line}V${HEIGHT}H0Z`} fill={`url(#${id})`} />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
