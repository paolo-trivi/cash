import { useState } from 'react';
import {
  ArrowLeftRight,
  CalendarClock,
  ChartColumn,
  Gauge,
  LayoutDashboard,
  Plus,
  Tags,
  Users,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import logoDark from '@/assets/logo-dark.svg';
import logoLight from '@/assets/logo-light.svg';
import { AmountsToggle } from '@/components/Amount';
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
import { navigate, useLocation } from '@/lib/router';
import { useStore } from '@/lib/store';
import { Accounts } from '@/views/Accounts';
import { Analysis } from '@/views/Analysis';
import { Budgets } from '@/views/Budgets';
import { Categories } from '@/views/Categories';
import { Dashboard } from '@/views/Dashboard';
import { Family } from '@/views/Family';
import { RecurringView } from '@/views/Recurring';
import { Transactions } from '@/views/Transactions';

const VIEWS: Record<string, [string, LucideIcon, () => React.ReactNode]> = {
  '/': ['Panoramica', LayoutDashboard, Dashboard],
  '/movimenti': ['Movimenti', ArrowLeftRight, Transactions],
  '/analisi': ['Analisi', ChartColumn, Analysis],
  '/budget': ['Budget', Gauge, Budgets],
  '/scadenze': ['Scadenze', CalendarClock, RecurringView],
  '/conti': ['Conti', WalletCards, Accounts],
  '/categorie': ['Categorie', Tags, Categories],
  '/famiglia': ['Famiglia', Users, Family],
};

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
      <SidebarHeader className="h-14 flex-row items-center gap-2.5 px-4 group-data-[collapsible=icon]:px-1">
        <img src={logoLight} alt="" className="size-7 dark:hidden" />
        <img src={logoDark} alt="" className="hidden size-7 dark:block" />
        <span className="font-semibold group-data-[collapsible=icon]:hidden">
          Cash
        </span>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {Object.keys(VIEWS)
              .filter((to) => to !== '/famiglia')
              .map(item)}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <p className="truncate px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
          Ciao {me.name}
        </p>
        <SidebarMenu>{item('/famiglia')}</SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export function App() {
  const location = useLocation();
  const path = location.split('?')[0]!;
  const { loading } = useStore();
  const [adding, setAdding] = useState(false);
  const View = VIEWS[path]?.[2];
  return (
    <SidebarProvider>
      <Navigation path={path} />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 rounded-t-xl border-b bg-background px-4">
          <SidebarTrigger />
          {loading ? <Spinner /> : null}
          <div className="ml-auto flex items-center gap-2">
            <AmountsToggle />
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              Nuovo movimento
            </Button>
          </div>
        </header>
        <div
          // Una vista nuova riparte dai filtri scritti nell'indirizzo.
          key={location}
          className="section-enter mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6"
        >
          {View ? (
            <View />
          ) : (
            <p>
              Pagina inesistente.{' '}
              <a href="/" className="underline">
                Vai alla panoramica
              </a>
            </p>
          )}
        </div>
      </SidebarInset>
      {adding ? <TransactionDialog onClose={() => setAdding(false)} /> : null}
    </SidebarProvider>
  );
}
