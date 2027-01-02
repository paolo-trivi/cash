import {
  Bell,
  ChartColumn,
  ChevronRight,
  Gauge,
  ReceiptEuro,
  Tags,
  TrendingUp,
  UserRound,
  Users,
  WalletCards,
} from 'lucide-react';
import { budgetProgress } from '@domain/summary';
import { LogoImages } from '@/components/Brand';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/shared';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

/** Le sezioni che sul telefono non stanno nella barra in basso. */
export function More() {
  const { accounts, budgets, categories, counted, me, members, month, year } =
    useStore();
  const over = budgetProgress(budgets, counted, categories, month).filter(
    (item) => item.spent > item.budget,
  ).length;
  const active = accounts.filter((item) => !item.archived).length;
  const rows = [
    // Il profilo si cambia in Famiglia, accanto al proprio nome.
    ['/famiglia', 'Il tuo profilo', UserRound, me.name],
    [
      '/conti',
      'Conti',
      WalletCards,
      active === 0
        ? 'Aggiungi il primo conto'
        : `${active === 1 ? '1 attivo' : `${active} attivi`}, saldi e banche`,
    ],
    [
      '/patrimonio',
      'Patrimonio',
      TrendingUp,
      'Totale nel tempo e investimenti',
    ],
    ['/analisi', 'Analisi', ChartColumn, `Andamento e categorie del ${year}`],
    [
      '/budget',
      'Budget',
      Gauge,
      over === 0
        ? 'Limiti di spesa mensili'
        : over === 1
          ? '1 budget superato'
          : `${over} budget superati`,
    ],
    ['/rimborsi', 'Rimborsi', ReceiptEuro, 'Le rate del 730 da ricevere'],
    ['/categorie', 'Categorie', Tags, 'Categorie e regole automatiche'],
    ['/notifiche', 'Promemoria', Bell, 'Cosa ricordarti, quando e come'],
    [
      '/famiglia',
      'Famiglia',
      Users,
      members.length === 1 ? me.name : `${members.length} persone`,
    ],
  ] as const;
  return (
    <>
      <PageHeader title="Altro" />
      <Card className="gap-0 py-0">
        <ul className="divide-y">
          {rows.map(([to, label, Icon, hint]) => (
            <li key={label}>
              <a
                href={to}
                className="@container flex min-h-16 items-center gap-3 px-4 py-2.5 outline-none focus-visible:bg-muted active:bg-muted/60"
                onClick={(event) => {
                  event.preventDefault();
                  navigate(to);
                }}
              >
                {/* Con il testo molto ingrandito il posto serve alle parole. */}
                <span className="hidden size-9 shrink-0 place-items-center rounded-lg bg-muted @[12rem]:grid">
                  <Icon
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="size-5"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium">{label}</span>
                  <span className="block text-sm break-words text-muted-foreground">
                    {hint}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted-foreground"
                />
              </a>
            </li>
          ))}
        </ul>
      </Card>
      <span aria-hidden="true" className="mx-auto mt-6 size-16 opacity-40">
        <LogoImages />
      </span>
    </>
  );
}
