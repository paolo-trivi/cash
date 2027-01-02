import logo from '@/assets/logo-light.svg';
import { dayIt } from '@/lib/format';

const RAMP = ' .·:-=+*#';
/** Le onde di caratteri della Panoramica, ferme. */
const WAVES = Array.from({ length: 16 }, (_, row) =>
  Array.from({ length: 200 }, (_, column) => {
    const level =
      Math.sin(column / 9 + row / 2.5) * Math.cos(column / 15 - row / 3.5);
    return RAMP[Math.round(((level + 1) / 2) * (RAMP.length - 1))];
  }).join(''),
).join('\n');

/** Lo schermo bloccato come sarà all'arrivo del prossimo promemoria. */
export function ReminderPreview({
  date,
  hour,
  title,
  body,
}: {
  date: string;
  hour: number;
  title: string;
  body: string;
}) {
  return (
    <div className="relative isolate overflow-hidden rounded-xl bg-linear-to-b from-[oklch(0.34_0.04_134)] to-[oklch(0.2_0.025_134)] px-4 pt-7 pb-6 text-white">
      <pre
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden font-mono text-[13px] leading-[15px] text-white/15"
      >
        {WAVES}
      </pre>
      <p className="text-center">
        <span className="block text-sm font-medium text-white/85 first-letter:uppercase">
          {dayIt(date)}
        </span>
        <span className="block text-[min(3.75rem,22vw)] leading-tight font-semibold tracking-tight tabular-nums">
          {hour}:00
        </span>
      </p>
      <div className="mx-auto mt-5 flex max-w-sm items-start gap-3 rounded-2xl bg-white/90 p-3 text-sm text-black shadow-lg">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white p-1 shadow-xs">
          <img src={logo} alt="" className="size-full" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap justify-between gap-x-2">
            <span className="font-semibold">{title}</span>
            <span className="shrink-0 text-xs text-black/60">adesso</span>
          </span>
          <span className="block whitespace-pre-line">{body}</span>
        </span>
      </div>
    </div>
  );
}
