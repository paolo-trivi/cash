import { useState } from 'react';
import {
  ArrowLeftRight,
  CalendarPlus,
  CircleCheck,
  ListChecks,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { inScope, isChildScope } from '@domain/owners';
import { useConnectionName } from '@/components/AutomationCard';
import { BottomSheet } from '@/components/BottomSheet';
import { ChildUseCard } from '@/components/ChildUse';
import { UnusualCard } from '@/components/Exceptional';
import { LinkRow } from '@/components/LinkRow';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { bankAlerts, banksInScope, othersFine } from '@/lib/bank-alerts';
import { childQuestions, toDo } from '@/lib/overview';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

/** Una cosa da controllare altrove: che cos'è e dove si sistema. */
function Notice({
  icon: Icon,
  urgent,
  lines,
  note,
  action,
  onClick,
}: {
  icon: LucideIcon;
  urgent?: boolean;
  lines: string[];
  note?: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <Card className="min-w-0 flex-row items-start gap-3 px-4">
      <Icon
        aria-hidden="true"
        className={
          urgent
            ? 'mt-0.5 size-5 shrink-0 text-destructive'
            : 'mt-0.5 size-5 shrink-0 text-accent dark:text-primary'
        }
      />
      <div className="grid min-w-0 flex-1 gap-3">
        <ul className="grid gap-2">
          {lines.map((line) => (
            <li key={line} className="wrap-anywhere">
              {line}
            </li>
          ))}
          {note ? <li className="text-muted-foreground">{note}</li> : null}
        </ul>
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={onClick}
        >
          {action}
        </Button>
      </div>
    </Card>
  );
}

/**
 * Tutto ciò che aspetta una risposta, in una riga. Le banche e i giroconti
 * riguardano la famiglia, e nella vista di un figlio sarebbero fuori posto; le
 * domande, i conti che si stanno guardando.
 */
export function ToDoRow() {
  const store = useStore();
  const { accounts, automation, scope, transferHints } = store;
  const nameOf = useConnectionName();
  const [open, setOpen] = useState(false);
  const ids = new Set(inScope(accounts, scope).map((item) => item.id));
  const ours = <T extends { accountId: string }>(items: T[]) =>
    items.filter((item) => ids.has(item.accountId));
  const read = banksInScope(accounts, automation, scope);
  const banks = bankAlerts(read.accounts, read.automation, nameOf);
  // Di chi sono i giroconti non si sa: il server dice solo quanti sono.
  const transfers =
    transferHints.latest && !isChildScope(accounts, scope)
      ? transferHints.count
      : 0;
  const proposals = ours(store.suggestions).length;
  const unusual = ours(store.unusual);
  const { count, title, detail, urgent } = toDo({
    banks,
    transfers,
    proposals,
    questions:
      unusual.length + childQuestions(store.childMoves, accounts, scope).length,
  });
  return (
    <>
      {count ? (
        <LinkRow
          icon={urgent ? TriangleAlert : ListChecks}
          urgent={urgent}
          title={title}
          dialog
          onClick={() => setOpen(true)}
        >
          {detail.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </LinkRow>
      ) : null}
      {open ? (
        <BottomSheet title="Da fare" onClose={() => setOpen(false)}>
          <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-start gap-3 pt-px text-sm md:grid-cols-2 md:gap-4">
            {banks.length ? (
              <Notice
                icon={TriangleAlert}
                urgent={urgent}
                lines={banks.map((item) => item.text)}
                {...(othersFine(read.automation.connections)
                  ? { note: 'Le altre banche sono aggiornate.' }
                  : {})}
                action="Vai ai conti"
                onClick={() => navigate('/conti')}
              />
            ) : null}
            {transfers ? (
              <Notice
                icon={ArrowLeftRight}
                lines={[
                  `${
                    transfers === 1
                      ? '1 giroconto da confermare'
                      : `${transfers} giroconti da confermare`
                  }: finché non decidi, contano come entrate e uscite.`,
                ]}
                action="Controlla"
                onClick={() =>
                  navigate(
                    // Sono di tutta la famiglia, qualunque sia la vista.
                    `/movimenti?tipo=da-confermare&conto=&periodo=${transferHints.latest!.slice(0, 4)}`,
                  )
                }
              />
            ) : null}
            <UnusualCard items={unusual} />
            <ChildUseCard />
            {proposals ? (
              <Notice
                icon={CalendarPlus}
                lines={[
                  proposals === 1
                    ? '1 nuova scadenza trovata fra i movimenti, da confermare.'
                    : `${proposals} nuove scadenze trovate fra i movimenti, da confermare.`,
                ]}
                action="Vedi le proposte"
                onClick={() => navigate('/scadenze')}
              />
            ) : null}
            {count ? null : (
              <p
                role="status"
                className="col-span-full flex items-center justify-center gap-2 py-8 text-base"
              >
                <CircleCheck
                  aria-hidden="true"
                  className="size-5 text-accent dark:text-primary"
                />
                Tutto fatto, grazie.
              </p>
            )}
          </div>
        </BottomSheet>
      ) : null}
    </>
  );
}
