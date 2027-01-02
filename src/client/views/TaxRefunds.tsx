import { useRef, useState } from 'react';
import {
  CalendarCheck,
  CalendarRange,
  FileUp,
  PiggyBank,
  ReceiptEuro,
} from 'lucide-react';
import { localDate } from '@domain/dates';
import type { TaxReturn } from '@domain/model';
import {
  latestReturns,
  refundForecast,
  yearlyRefund,
} from '@domain/tax-refunds';
import { Amount } from '@/components/Amount';
import { ShareBar } from '@/components/charts';
import { EmptyState, PageHeader, RoomyStats } from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import { TaxReturnDialog } from '@/components/TaxReturnDialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { useIsMobile } from '@/hooks/use-mobile';
import { useStore } from '@/lib/store';
import { readTaxFiles, type TaxDraft } from '@/lib/tax';

const sum = (items: { amount: number }[]) =>
  items.reduce((total, item) => total + item.amount, 0);

/** Le detrazioni a rate del 730: quanto deve ancora tornare, anno per anno. */
export function TaxRefunds() {
  const { canScan, me, members, taxReturns } = useStore();
  const isMobile = useIsMobile();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();
  const [drafts, setDrafts] = useState<TaxDraft[]>([]);
  const [step, setStep] = useState(0);
  const [editing, setEditing] = useState<TaxReturn>();
  const [openYear, setOpenYear] = useState<number>();

  const today = Number(localDate().slice(0, 4));
  const forecast = refundForecast(taxReturns, today);
  const [next] = forecast;
  const last = forecast.at(-1);
  const highest = Math.max(0, ...forecast.map((item) => item.total));
  const shown = openYear ?? next?.year;
  const newest = latestReturns(taxReturns);
  const name = (id: string) =>
    members.find((item) => item.id === id)?.name ?? '';

  const read = async (files: File[]) => {
    setReading(true);
    setError(undefined);
    try {
      setStep(0);
      setDrafts(await readTaxFiles(files, { canScan, members, me: me.id }));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setReading(false);
    }
  };
  const upload = () => input.current?.click();
  const byHand = () => {
    setStep(0);
    setDrafts([
      {
        memberId: me.id,
        year: today - 1,
        refund: null,
        rates: [],
        doubts: [],
        verified: false,
      },
    ]);
  };
  const draft = drafts[step];

  return (
    <>
      <PageHeader
        title="Rimborsi"
        // Sul telefono resterebbe solo un'icona: il pulsante sta nella pagina.
        actions={
          isMobile
            ? []
            : [
                {
                  label: 'Carica il 730',
                  icon: FileUp,
                  onClick: upload,
                  disabled: reading,
                },
              ]
        }
      />
      {isMobile && taxReturns.length ? (
        <Button variant="outline" disabled={reading} onClick={upload}>
          <FileUp aria-hidden="true" />
          Carica il 730
        </Button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={canScan ? 'application/pdf,image/*' : 'application/pdf'}
        multiple={canScan}
        className="hidden"
        aria-label="PDF o foto del 730"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length) void read(files);
        }}
      />
      {reading ? (
        <p role="status" className="flex items-center gap-2 text-sm">
          <Spinner />
          Leggo il 730…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {next && last ? (
        <>
          <RoomyStats className="lg:[&_[role=group]>div]:grid-cols-3">
            <StatGroup label="Rimborsi futuri">
              <StatCard
                title={`Nel ${next.year}`}
                icon={CalendarCheck}
                value={<Amount cents={next.total} />}
                wide
                hero
              >
                dalle spese già fatte
              </StatCard>
              <StatCard
                title="Ancora da ricevere"
                icon={PiggyBank}
                value={
                  <Amount
                    cents={forecast.reduce((all, item) => all + item.total, 0)}
                  />
                }
              >
                in tutto
              </StatCard>
              <StatCard
                title="Ultimo anno"
                icon={CalendarRange}
                value={last.year}
              >
                <Amount cents={last.total} /> in quell’anno
              </StatCard>
            </StatGroup>
          </RoomyStats>
          <Card className="gap-0 pb-0">
            <CardHeader className="border-b">
              <CardTitle>Anno per anno</CardTitle>
              <CardDescription>
                È una stima. Ogni rata riduce le tasse di quell’anno, quindi
                torna tutta solo se ne paghi abbastanza.
              </CardDescription>
            </CardHeader>
            <ul className="divide-y">
              {forecast.map(({ year, total, sources }) => (
                <li key={year}>
                  <button
                    type="button"
                    aria-expanded={shown === year}
                    className="grid w-full gap-1.5 px-4 py-3 text-left outline-none focus-visible:bg-muted hover:bg-muted/40"
                    onClick={() => setOpenYear(shown === year ? 0 : year)}
                  >
                    <span className="flex justify-between gap-3">
                      <span className="font-medium">{year}</span>
                      <span className="font-medium tabular-nums">
                        <Amount cents={total} />
                      </span>
                    </span>
                    <ShareBar
                      value={total}
                      max={highest}
                      className="bg-primary"
                    />
                  </button>
                  {shown === year ? (
                    <ul className="grid gap-2 px-4 pb-3 text-sm">
                      {sources.map((item, index) => (
                        <li
                          key={index}
                          className="flex flex-wrap justify-between gap-x-3"
                        >
                          <span className="min-w-0 flex-1 basis-32">
                            <span className="block">
                              {item.description}
                              {item.year ? ` ${item.year}` : ''}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {[
                                newest.length > 1 ? name(item.memberId) : '',
                                `rata ${item.installment} di ${item.installments}`,
                                item.until === year
                                  ? 'è l’ultima'
                                  : `fino al ${item.until}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                          <span className="ml-auto shrink-0 tabular-nums">
                            <Amount cents={item.amount} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        </>
      ) : null}
      {taxReturns.length ? (
        <Card className="gap-0 pb-0">
          <CardHeader className="border-b">
            <CardTitle>730 caricati</CardTitle>
            <CardDescription>
              Per ogni persona vale l’ultimo: contiene già le rate dei
              precedenti.
            </CardDescription>
          </CardHeader>
          <ul className="divide-y">
            {taxReturns.map((item) => {
              const yearly = sum(
                item.rates.map((rate) => ({ amount: yearlyRefund(rate) })),
              );
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-x-3 px-4 py-3 text-left outline-none focus-visible:bg-muted hover:bg-muted/40"
                    onClick={() => setEditing(item)}
                  >
                    <span className="min-w-0 flex-1 basis-32">
                      <span className="sr-only">Modifica </span>
                      <span className="block font-medium">
                        {name(item.memberId)}, {item.year}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        <Amount cents={yearly} /> da{' '}
                        {item.rates.length === 1
                          ? 'una spesa a rate'
                          : `${item.rates.length} spese a rate`}
                      </span>
                    </span>
                    {item.refund === null ? null : (
                      <span className="ml-auto shrink-0 text-right">
                        <span className="block font-medium tabular-nums">
                          <Amount cents={item.refund} />
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          rimborso avuto
                        </span>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <EmptyState
          icon={ReceiptEuro}
          title="Quanto deve ancora tornare?"
          description={`Carica il 730: Cash trova le spese che recuperi a rate, come ristrutturazioni e mobili, e calcola i rimborsi dei prossimi anni. Il PDF si legge qui, senza inviarlo.${
            canScan
              ? ' Se hai solo la carta, fotografa il Quadro E e il prospetto 730-3: le foto le legge Cloudflare e non si conservano.'
              : ''
          }`}
        >
          <Button onClick={upload} disabled={reading}>
            <FileUp aria-hidden="true" />
            Carica il 730
          </Button>
          <Button variant="ghost" onClick={byHand}>
            Scrivi le rate a mano
          </Button>
        </EmptyState>
      )}
      {draft ? (
        <TaxReturnDialog
          key={step}
          draft={draft}
          step={
            drafts.length > 1 ? `${step + 1} di ${drafts.length}` : undefined
          }
          onSaved={() => {
            if (step + 1 >= drafts.length) return;
            setStep(step + 1);
            return false;
          }}
          onClose={() => setDrafts([])}
        />
      ) : editing ? (
        <TaxReturnDialog
          draft={{ ...editing, doubts: [], verified: false }}
          id={editing.id}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </>
  );
}
