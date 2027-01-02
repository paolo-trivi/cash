import { useEffect, useState } from 'react';
import { Bell, Eye, Users } from 'lucide-react';
import { scopeOf, scopes } from '@domain/owners';
import { HIDE_KEY } from '@/components/Amount';
import { BottomSheet } from '@/components/BottomSheet';
import { INTRO_END_EVENT } from '@/components/Brand';
import { Button } from '@/components/ui/button';
import { shouldWelcome } from '@/lib/first-visit';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

const keyOf = (memberId: string) => `cash.benvenuto.${memberId}`;

/** Tre righe per chi entra la prima volta, e poi mai più. */
export function FirstVisit() {
  const { accounts, me, members } = useStore();
  const [open, setOpen] = useState(() =>
    shouldWelcome({
      seen: localStorage.getItem(keyOf(me.id)) !== null,
      hasAccounts: accounts.length > 0,
      choseHome: me.home !== '',
      usedEye: localStorage.getItem(HIDE_KEY) !== null,
      reminded:
        'Notification' in window && Notification.permission === 'granted',
    }),
  );
  // Prima finisce l'apertura col logo, che sta sopra a tutto.
  const [ready, setReady] = useState(
    () => !document.querySelector('.cash-intro'),
  );
  useEffect(() => {
    const show = () => setReady(true);
    window.addEventListener(INTRO_END_EVENT, show, { once: true });
    return () => window.removeEventListener(INTRO_END_EVENT, show);
  }, []);
  if (!open || !ready) return null;
  const close = () => {
    localStorage.setItem(keyOf(me.id), '1');
    setOpen(false);
  };
  const people = scopes(accounts, members);
  const lines = [
    {
      icon: Users,
      title: 'I conti di tutta la famiglia, insieme',
      text: !people.length
        ? 'Saldo, entrate e uscite sono già nella prima pagina.'
        : people.some((item) => item.value === scopeOf(me.id))
          ? 'Per vedere solo i tuoi, in alto tocca «Famiglia» e scegli il tuo nome.'
          : 'Per vedere quelli di una persona sola, in alto tocca «Famiglia» e scegli il suo nome.',
    },
    {
      icon: Eye,
      title: 'Un occhio che nasconde gli importi',
      text: 'È in alto a destra: toccalo quando c’è qualcuno vicino.',
    },
    {
      icon: Bell,
      title: 'Promemoria prima delle scadenze',
      text: 'Arrivano sul telefono, se li vuoi.',
    },
  ];
  return (
    <BottomSheet
      title={`Ciao ${me.name}, ti diamo il benvenuto in Cash`}
      onClose={close}
      footer={
        <Button
          className="mx-auto flex w-full max-w-lg md:h-10 md:text-base"
          onClick={close}
        >
          Ho capito
        </Button>
      }
    >
      <ul className="mx-auto grid max-w-lg gap-5 py-2">
        {lines.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/15">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-medium">{title}</span>
              <span className="text-sm text-pretty text-muted-foreground">
                {text}
              </span>
              {Icon === Bell ? (
                <Button
                  variant="outline"
                  className="mt-2 justify-self-start"
                  onClick={() => {
                    close();
                    navigate('/notifiche');
                  }}
                >
                  Scegli i promemoria
                </Button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </BottomSheet>
  );
}
