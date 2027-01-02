import { useEffect, useId, useState, type ReactNode } from 'react';
import { Bell, BellOff, Send } from 'lucide-react';
import { romeDate, romeHour, shiftDays } from '@domain/dates';
import type { PushPrefs, PushState, Recurring } from '@domain/model';
import { notices } from '@domain/notices';
import { nextReminder, othersAccounts, REMINDER_DAYS } from '@domain/reminders';
import { useAmountsHidden } from '@/components/Amount';
import { ReminderPreview } from '@/components/ReminderPreview';
import { ChoiceField, PageHeader } from '@/components/shared';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SelectField } from '@/components/ui/selection-field';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import {
  dueIt,
  reminderOptions,
  reminderValue,
  remindDaysOf,
} from '@/lib/format';
import { CategoryTile } from '@/lib/icons';
import {
  disablePush,
  enablePush,
  pushSupport,
  readPush,
  savePush,
  testPush,
} from '@/lib/push';
import { useStore } from '@/lib/store';

const DEFAULTS: PushPrefs = {
  due: true,
  increase: true,
  budget: true,
  bank: true,
  amounts: false,
  dueDays: [3],
  hour: 8,
};
const OTHERS: [
  key: 'increase' | 'budget' | 'bank',
  label: string,
  hint: string,
][] = [
  ['increase', 'Rincari', 'Una spesa fissa è aumentata di più del 3%'],
  ['budget', 'Budget', 'All’80% del limite del mese, e quando lo superi'],
  [
    'bank',
    'Banche e prezzi',
    'Autorizzazione in scadenza, o aggiornamenti fermi da 3 giorni',
  ],
];
/** Nessuno vuole essere svegliato. */
const HOURS = Array.from({ length: 17 }, (_, index) => index + 6);
/** Le scadenze attive in vista prima di «Mostra tutte». */
const SHOWN = 6;

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  children,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="py-3.5 first:pt-0 last:pb-0">
      {/* Si accende toccando la riga intera, non solo l'interruttore. */}
      <label className="flex min-h-[2.75rem] cursor-pointer items-center gap-3 select-none">
        <span className="min-w-0 flex-1">
          <span id={id} className="block font-medium md:text-sm">
            {label}
          </span>
          <span
            id={`${id}-hint`}
            className="block text-sm text-muted-foreground md:text-xs"
          >
            {hint}
          </span>
        </span>
        <Switch
          aria-labelledby={id}
          aria-describedby={`${id}-hint`}
          checked={checked}
          onCheckedChange={onChange}
        />
      </label>
      {children}
    </div>
  );
}

function DayChips({
  value,
  onChange,
}: {
  value: number[];
  onChange: (value: number[]) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Quanto prima</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
        {REMINDER_DAYS.map((days) => (
          <label
            key={days}
            className="grid h-[2.75rem] cursor-pointer place-items-center rounded-lg border px-1 text-center text-[min(1em,5vw)] leading-tight font-medium transition-colors motion-reduce:transition-none select-none has-checked:border-primary has-checked:bg-primary/20 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 md:h-9 md:text-sm"
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={value.includes(days)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...value, days].sort((a, b) => a - b)
                    : value.filter((entry) => entry !== days),
                )
              }
            />
            {days === 0
              ? 'Stesso giorno'
              : days === 1
                ? '1 giorno'
                : `${days} giorni`}
          </label>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {value.length
          ? 'Puoi sceglierne più di uno.'
          : 'Nessuno: ti avviso solo per le scadenze a cui dai un promemoria qui sotto.'}
      </p>
    </fieldset>
  );
}

function ReminderRow({
  item,
  dueDays,
  from,
  today,
}: {
  item: Recurring;
  dueDays: number[];
  /** Il primo giorno in cui può ancora arrivare un avviso, se sono attivi. */
  from: string | undefined;
  today: string;
}) {
  const { act, categories } = useStore();
  const next = from && nextReminder(item, dueDays, from);
  const past = item.nextDate < today;
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <CategoryTile
        categories={categories}
        id={item.categoryId}
        className="size-9 max-sm:hidden"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {item.description}
        </span>
        <span className="block text-xs text-muted-foreground">
          {past ? 'Era' : 'Scade'} {dueIt(item.nextDate, today).toLowerCase()}
        </span>
        {next && !past ? (
          <span className="flex items-center gap-1 text-xs font-medium text-accent dark:text-primary">
            <Bell aria-hidden="true" className="size-3 shrink-0" />
            Avviso {dueIt(next, today).toLowerCase()}
          </span>
        ) : null}
      </span>
      <SelectField
        aria-label={`Promemoria per ${item.description}`}
        className="w-[10.5rem] shrink-0"
        disabled={past && !item.active}
        options={reminderOptions(item.active)}
        value={reminderValue(item.remindDays, item.active)}
        onValueChange={(value) =>
          void act(
            () =>
              api('PUT', `/recurring/${item.id}/reminder`, {
                remindDays: remindDaysOf(value),
              }),
            'Promemoria aggiornato',
          )
        }
      />
    </li>
  );
}

export function Reminders() {
  const { accounts, me, recurring } = useStore();
  const hidden = useAmountsHidden();
  const support = pushSupport();
  const [state, setState] = useState<PushState>();
  const [prefs, setPrefs] = useState(DEFAULTS);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);

  useEffect(() => {
    if (support !== 'ready') return;
    readPush().then(
      (next) => {
        setState(next);
        if (next.prefs) setPrefs(next.prefs);
      },
      (cause: Error) => setError(cause.message),
    );
  }, [support]);

  const active = Boolean(state?.prefs);
  const blocked = support === 'ready' && Notification.permission === 'denied';
  const usable = support === 'ready' && !blocked;
  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      if (done) toast.add({ type: 'success', title: done });
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally {
      // Anche dopo un errore: l'attivazione può essere riuscita a metà.
      await readPush().then(setState, () => undefined);
      setBusy(false);
    }
  };
  const change = async (value: Partial<PushPrefs>) => {
    const next = { ...prefs, ...value };
    setPrefs(next);
    if (active && !(await run(() => savePush(next)))) setPrefs(prefs);
  };

  // L'ora delle notifiche è quella italiana, come sul server: all'estero
  // l'anteprima deve mostrare lo stesso giorno in cui arriverà davvero.
  const today = romeDate();
  const from = romeHour() < prefs.hour ? today : shiftDays(today, 1);
  const others = othersAccounts(accounts, me.id);
  const mine = recurring
    .filter((item) => !others.has(item.accountId))
    .toSorted((a, b) => a.nextDate.localeCompare(b.nextDate));
  const current = mine.filter(
    (item) => item.active && (item.amount < 0 || item.remindDays !== null),
  );
  const paused = mine.filter((item) => !item.active);

  // L'anteprima è la notifica vera del primo giorno utile.
  const dates = mine.map((item) => nextReminder(item, prefs.dueDays, from));
  const first = dates.filter((date) => date !== undefined).sort()[0];
  const next =
    first && prefs.due
      ? notices(
          {
            recurring: mine.filter((_, index) => dates[index] === first),
            accounts,
            connections: [],
            budgets: [],
          },
          me.id,
          // Con «Nascondi importi» l'anteprima non li scrive; la notifica vera sì.
          { ...prefs, amounts: prefs.amounts && !hidden },
          new Set(),
          first,
        ).find((notice) => notice.kind === 'due')
      : undefined;

  const row = (item: Recurring) => (
    <ReminderRow
      key={item.id}
      item={item}
      dueDays={prefs.dueDays}
      from={active && prefs.due ? from : undefined}
      today={today}
    />
  );
  return (
    <>
      <PageHeader title="Promemoria" />
      <Card>
        <CardHeader>
          <CardTitle>
            {active ? 'Ti avviso io' : 'Vuoi che ti avvisi io?'}
          </CardTitle>
          <CardDescription>
            {support === 'install'
              ? 'Su iPhone e iPad gli avvisi arrivano solo se Cash è nella schermata Home.'
              : support === 'unsupported'
                ? 'Questo browser non può ricevere avvisi. Su iPhone serve iOS 16.4 o successivo.'
                : blocked
                  ? 'Le notifiche di Cash sono bloccate. Riattivale nelle impostazioni del dispositivo o del browser, poi torna qui.'
                  : active
                    ? next
                      ? 'Il prossimo promemoria su questo dispositivo sarà così.'
                      : 'Attivi su questo dispositivo. Per ora nessuna scadenza da ricordare.'
                    : 'Scegli come, guarda l’anteprima e attiva. Vale per questo telefono o computer.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {usable && next && first ? (
            <ReminderPreview
              date={first}
              hour={prefs.hour}
              title={next.title}
              body={next.body}
            />
          ) : null}
          {support === 'install' ? (
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>
                In Safari tocca <strong>Condividi</strong>, poi{' '}
                <strong>Aggiungi alla schermata Home</strong>.
              </li>
              <li>Apri Cash dalla nuova icona.</li>
              <li>
                Torna in <strong>Altro → Promemoria</strong> e tocca{' '}
                <strong>Attiva</strong>.
              </li>
            </ol>
          ) : usable ? (
            <div className="flex flex-wrap gap-2 max-md:*:flex-1">
              {active ? (
                <>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(testPush, 'Prova inviata')}
                  >
                    <Send aria-hidden="true" />
                    Invia una prova
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(disablePush, 'Promemoria disattivati')
                    }
                  >
                    <BellOff aria-hidden="true" />
                    Disattiva
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy || !state}
                  onClick={() =>
                    void run(
                      () => enablePush(state!.publicKey, prefs),
                      'Promemoria attivi',
                    )
                  }
                >
                  <Bell aria-hidden="true" />
                  Attiva
                </Button>
              )}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {usable ? (
        <Card>
          <CardHeader>
            <CardTitle>Come li vuoi</CardTitle>
            <CardDescription>
              Ogni cosa si dice una volta sola. Se non c’è nulla, silenzio.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <fieldset className="divide-y" disabled={busy}>
              <legend className="sr-only">Come li vuoi</legend>
              <ToggleRow
                label="Scadenze"
                hint="Dei tuoi conti e di quelli comuni"
                checked={prefs.due}
                onChange={(due) => void change({ due })}
              >
                {prefs.due ? (
                  <div className="mt-4">
                    <DayChips
                      value={prefs.dueDays}
                      onChange={(dueDays) => void change({ dueDays })}
                    />
                  </div>
                ) : null}
              </ToggleRow>
              {OTHERS.map(([key, label, hint]) => (
                <ToggleRow
                  key={key}
                  label={label}
                  hint={hint}
                  checked={prefs[key]}
                  onChange={(value) => void change({ [key]: value })}
                />
              ))}
              <ToggleRow
                label="Mostra gli importi"
                hint="Si leggono anche a telefono bloccato"
                checked={prefs.amounts}
                onChange={(amounts) => void change({ amounts })}
              />
              <div className="pt-3.5">
                <ChoiceField
                  label="A che ora"
                  options={HOURS.map((hour) => ({
                    value: String(hour),
                    label: `Alle ${hour}:00`,
                  }))}
                  value={String(prefs.hour)}
                  onChange={(hour) => void change({ hour: Number(hour) })}
                />
              </div>
            </fieldset>
          </CardContent>
        </Card>
      ) : null}

      {current.length ? (
        <Card className="gap-0 pb-0">
          <CardHeader className="border-b">
            <CardTitle>Scadenza per scadenza</CardTitle>
            <CardDescription>
              Qui cambi il promemoria di una sola scadenza. Vale per tutti
              quelli che la vedono.
            </CardDescription>
          </CardHeader>
          <ul className="divide-y">
            {(all ? current : current.slice(0, SHOWN)).map(row)}
          </ul>
          {current.length > SHOWN && !all ? (
            <div className="border-t p-2">
              <Button
                variant="ghost"
                className="w-full"
                onClick={() => setAll(true)}
              >
                Mostra tutte ({current.length})
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}
      {paused.length ? (
        <Card className="gap-0 pb-0">
          <CardHeader className="border-b">
            <CardTitle>Non attive</CardTitle>
            <CardDescription>
              Non contano nelle previsioni e non risultano in ritardo. Se vuoi,
              te le ricordo lo stesso.
            </CardDescription>
          </CardHeader>
          <ul className="divide-y">{paused.map(row)}</ul>
        </Card>
      ) : null}
    </>
  );
}
