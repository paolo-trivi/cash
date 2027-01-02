import { useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  CalendarClock,
  ChartColumn,
  ChevronLeft,
  Ellipsis,
  Gauge,
  LayoutDashboard,
  Plus,
  ReceiptEuro,
  Tags,
  TrendingUp,
  Users,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AmountsToggle } from '@/components/Amount';
import { BrandLogo } from '@/components/Brand';
import { FirstVisit } from '@/components/FirstVisit';
import { HistoryRunner } from '@/components/HistoryRunner';
import { ViewChip } from '@/components/PersonView';
import { HeaderSlot } from '@/components/shared';
import { TransactionDialog } from '@/components/TransactionDialog';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { Spinner } from '@/components/ui/spinner';
import { useIsMobile } from '@/hooks/use-mobile';
import { navigate, useLocation } from '@/lib/router';
import { useStore } from '@/lib/store';
import { Accounts } from '@/views/Accounts';
import { Analysis } from '@/views/Analysis';
import { Budgets } from '@/views/Budgets';
import { Categories } from '@/views/Categories';
import { Dashboard } from '@/views/Dashboard';
import { Family } from '@/views/Family';
import { More } from '@/views/More';
import { Reminders } from '@/views/Reminders';
import { TaxRefunds } from '@/views/TaxRefunds';
import { RecurringView } from '@/views/Recurring';
import { Transactions } from '@/views/Transactions';
import { WealthView } from '@/views/Wealth';

const VIEWS: Record<string, [string, LucideIcon, () => React.ReactNode]> = {
  '/': ['Panoramica', LayoutDashboard, Dashboard],
  '/movimenti': ['Movimenti', ArrowLeftRight, Transactions],
  '/analisi': ['Analisi', ChartColumn, Analysis],
  '/budget': ['Budget', Gauge, Budgets],
  '/scadenze': ['Scadenze', CalendarClock, RecurringView],
  '/rimborsi': ['Rimborsi', ReceiptEuro, TaxRefunds],
  '/conti': ['Conti', WalletCards, Accounts],
  '/patrimonio': ['Patrimonio', TrendingUp, WealthView],
  '/categorie': ['Categorie', Tags, Categories],
  '/famiglia': ['Famiglia', Users, Family],
  '/notifiche': ['Promemoria', Bell, Reminders],
  '/altro': ['Altro', Ellipsis, More],
};

/** Le sezioni che mostrano solo i conti scelti, e lo dicono in cima. */
const FILTERED = ['/', '/scadenze', '/analisi', '/patrimonio'];

/** In fondo alla barra laterale. */
const FOOTER = ['/notifiche', '/famiglia'];

function Navigation({ path }: { path: string }) {
  const { setOpenMobile } = useSidebar();
  const { me } = useStore();
  const go = (to: string) => (event: React.MouseEvent) => {
    // Ctrl o Cmd aprono una scheda nuova come in un link normale.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    setOpenMobile(false);
    navigate(to);
  };
  const item = (to: string) => {
    const [label, Icon] = VIEWS[to]!;
    const active = path === to;
    return (
      <SidebarMenuItem key={to}>
        <SidebarMenuButton
          render={<a href={to} onClick={go(to)} />}
          isActive={active}
          aria-current={active ? 'page' : undefined}
          tooltip={label}
        >
          <Icon aria-hidden="true" strokeWidth={1.75} />
          <span>{label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };
  return (
    <Sidebar variant="inset" collapsible="icon" className="cash-sidebar">
      <SidebarHeader className="h-24 items-center justify-center group-data-[collapsible=icon]:h-14">
        <BrandLogo className="size-14 group-data-[collapsible=icon]:size-7" />
        <span className="sr-only">Cash</span>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {Object.keys(VIEWS)
              .filter((to) => !FOOTER.includes(to) && to !== '/altro')
              .map(item)}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <p className="truncate px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
          Ciao {me.name}
        </p>
        <SidebarMenu>{FOOTER.map(item)}</SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** Le sezioni sempre a portata di pollice; le altre stanno in «Altro». */
const TABS = ['/', '/movimenti', '/scadenze', '/altro'];

/**
 * Con il testo ingrandito le scritte crescono finché stanno nella loro
 * colonna: «Panoramica» è la più lunga, e ne occupa un quinto dello schermo.
 */
function TabBar({ path, onAdd }: { path: string; onAdd: () => void }) {
  const current = TABS.includes(path) ? path : '/altro';
  const tab = (to: string) => {
    const [label, Icon] = VIEWS[to]!;
    return (
      <a
        key={to}
        href={to}
        aria-current={current === to ? 'page' : undefined}
        className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[min(0.6875rem,3.2vw)] font-medium text-muted-foreground outline-none focus-visible:bg-muted active:opacity-60 aria-[current=page]:text-foreground dark:aria-[current=page]:text-primary"
        onClick={(event) => {
          event.preventDefault();
          navigate(to);
        }}
      >
        <Icon
          aria-hidden="true"
          className="size-[min(--spacing(6),32px)]"
          strokeWidth={current === to ? 2.25 : 1.75}
        />
        <span className="max-w-full truncate">{label}</span>
      </a>
    );
  };
  return (
    <nav
      aria-label="Sezioni"
      className="fixed inset-x-0 bottom-0 z-30 flex h-(--tab-bar) border-t bg-background/90 px-[max(0.25rem,env(safe-area-inset-left))] pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden"
    >
      {TABS.slice(0, 2).map(tab)}
      <div className="grid flex-1 place-items-center">
        <button
          type="button"
          aria-label="Nuovo movimento"
          className="grid size-[min(3.25rem,64px)] place-items-center rounded-full bg-primary text-foreground shadow-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:opacity-80 dark:text-primary-foreground"
          onClick={onAdd}
        >
          <Plus aria-hidden="true" className="size-[min(--spacing(7),36px)]" />
        </button>
      </div>
      {TABS.slice(2).map(tab)}
    </nav>
  );
}

export function App() {
  const location = useLocation();
  const path = location.split('?')[0]!;
  const { loading, scope } = useStore();
  const isMobile = useIsMobile();
  const [adding, setAdding] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [title, , View] = VIEWS[path] ?? ['Cash'];
  const viewChip = scope && FILTERED.includes(path) ? <ViewChip /> : null;
  return (
    <SidebarProvider>
      <Navigation path={path} />
      <SidebarInset className="min-w-0">
        <header className="cash-header sticky top-0 z-20 flex h-(--top-bar) items-center gap-2 bg-background/90 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-lg md:z-10 md:h-14 md:rounded-t-xl md:border-b md:bg-background md:pt-0 md:backdrop-blur-none">
          <SidebarTrigger className="max-md:hidden" />
          {TABS.includes(path) ? (
            // Nella Panoramica il logo è quello grande, subito sotto.
            path === '/' ? null : (
              <BrandLogo className="size-[min(--spacing(8),40px)] md:hidden" />
            )
          ) : (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Torna ad Altro"
              className="-ml-3 md:hidden"
              onClick={() => navigate('/altro')}
            >
              <ChevronLeft
                aria-hidden="true"
                className="size-[min(--spacing(6),32px)]"
              />
            </Button>
          )}
          <h1 className="min-w-0 truncate text-[min(1.5rem,7vw)] font-bold tracking-tight md:hidden">
            {title}
          </h1>
          {/* Sul computer qui c'è posto, e resta in vista scorrendo. */}
          {isMobile ? null : viewChip}
          {loading ? <Spinner /> : null}
          <div className="ml-auto flex shrink-0 items-center gap-2 max-md:-mr-2.5 max-md:gap-0">
            <AmountsToggle />
            <div ref={setSlot} className="contents md:hidden" />
            <Button className="max-md:hidden" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              Nuovo movimento
            </Button>
          </div>
        </header>
        <HistoryRunner />
        <HeaderSlot value={slot}>
          <div
            // Una vista nuova riparte dai filtri scritti nell'indirizzo. Il
            // profilo è un pannello: chiuso lui, Famiglia resta com'è.
            key={location.replace('?profilo', '')}
            aria-busy={loading}
            className="section-enter mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 pt-2 max-md:pb-[calc(var(--tab-bar)+1.5rem)] md:gap-5 md:p-6"
          >
            {isMobile && viewChip ? (
              <div className="-mt-1 -mb-2">{viewChip}</div>
            ) : null}
            {View ? (
              // Dentro la chiave: cambiando sezione si riparte, e il menu resta vivo.
              <ErrorBoundary>
                <View />
              </ErrorBoundary>
            ) : (
              <p>
                Pagina inesistente.{' '}
                <a href="/" className="underline">
                  Vai alla panoramica
                </a>
              </p>
            )}
          </div>
        </HeaderSlot>
      </SidebarInset>
      <TabBar path={path} onAdd={() => setAdding(true)} />
      {path === '/' ? <FirstVisit /> : null}
      {adding ? <TransactionDialog onClose={() => setAdding(false)} /> : null}
    </SidebarProvider>
  );
}
