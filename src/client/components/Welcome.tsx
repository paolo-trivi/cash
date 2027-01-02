import { Landmark, LockKeyhole, Plus, Users } from 'lucide-react';
import { AsciiHero } from '@/components/AsciiHero';
import { Button } from '@/components/ui/button';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

const LINES = [
  [Users, 'Tutti i conti di casa in un posto solo, con entrate e uscite.'],
  [Landmark, 'Collega la banca e i movimenti arrivano da soli ogni giorno.'],
  [LockKeyhole, 'Cash legge e basta: non può spostare né spendere i soldi.'],
] as const;

/** Al posto della Panoramica finché non c'è nessun conto. */
export function Welcome() {
  const { me } = useStore();
  return (
    <div className="relative isolate flex min-w-0 flex-col">
      <AsciiHero />
      <div className="mx-auto flex w-full max-w-sm flex-col gap-6 pt-10">
        <h2 className="text-center text-2xl font-semibold tracking-tight text-balance wrap-anywhere">
          Ciao {me.name}, partiamo dai conti
        </h2>
        <ul className="grid gap-4">
          {LINES.map(([Icon, text]) => (
            <li key={text} className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/15">
                <Icon aria-hidden="true" className="size-5" />
              </span>
              <span className="text-pretty">{text}</span>
            </li>
          ))}
        </ul>
        <div className="grid gap-2">
          <Button
            className="md:h-10 md:text-base"
            onClick={() => navigate('/conti')}
          >
            <Plus aria-hidden="true" />
            Crea un conto
          </Button>
          <Button
            variant="outline"
            className="md:h-10 md:text-base"
            onClick={() => navigate('/conti')}
          >
            <Landmark aria-hidden="true" />
            Collega la banca
          </Button>
        </div>
      </div>
    </div>
  );
}
