import { useState } from 'react';
import { cn } from 'cn';
import {
  Archive,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  ChevronDown,
  ChevronRight,
  CreditCard,
  House,
  Landmark,
  Pencil,
  PiggyBank,
  Plus,
  Trash2,
  TrendingUp,
  WalletCards,
} from 'lucide-react';
import {
  byHand,
  changedBalance,
  groupAccounts,
  ownerName,
} from '@domain/account-list';
import { mergeRanges, rangeGaps } from '@domain/dates';
import {
  ACCOUNT_KINDS,
  BANKS,
  type Account,
  type AccountInput,
  type AccountUpdate,
} from '@domain/model';
import { fieldEuro, parseEuro } from '@domain/money';
import { FAMILY, inScope } from '@domain/owners';
import { balances } from '@domain/summary';
import finecoLogo from '@/assets/banks/fineco.svg';
import revolutLogo from '@/assets/banks/revolut.svg';
import { Amount } from '@/components/Amount';
import {
  BankConnections,
  BankStatus,
  SourceNote,
  useConnectLabel,
} from '@/components/AutomationCard';
import { BankWizard } from '@/components/BankWizard';
import { SpendableNote } from '@/components/PendingPayments';
import {
  ChoiceField,
  ConfirmDialog,
  EmptyState,
  FormDialog,
  PageHeader,
  RoomyStats,
  TextField,
  useMemberOptions,
} from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import { CheckField } from '@/components/TransactionDialog';
import { TransferDialog } from '@/components/TransferDialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { ACCOUNT_KIND_LABELS, dateIt, movements } from '@/lib/format';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

const KIND_ICONS = {
  bank: Landmark,
  card: CreditCard,
  cash: Banknote,
  savings: PiggyBank,
  investment: TrendingUp,
  loan: House,
};
const BALANCE_HINTS: Partial<Record<AccountInput['kind'], string>> = {
  investment:
    'Scrivi quanto vale oggi: Cash ricorda ogni cambiamento. Per un BTP, con il codice ISIN e il valore nominale, si aggiorna da solo ogni giorno con il prezzo di Borsa.',
  loan: 'Scrivi quanto resta da restituire, con il segno meno, per esempio -43.000,00.',
};
/** I colori delle carte originali per le banche note, toni caldi per il resto. */
const BANK_BRANDS: Partial<
  Record<string, { logo: string; card: string; logoClass: string }>
> = {
  Fineco: { logo: finecoLogo, card: 'bg-[#00549f]', logoClass: 'h-5' },
  Revolut: {
    logo: revolutLogo,
    card: 'from-neutral-700 to-neutral-950',
    logoClass: 'h-4 invert',
  },
};
const OTHER_BANKS = '…';
const KIND_CARDS: Record<AccountInput['kind'], string> = {
  bank: 'from-[#4d6143] to-[#1f2b1b]',
  card: 'from-[#3a3936] to-[#121211]',
  cash: 'from-[#7a5138] to-[#3a2419]',
  savings: 'from-[#6e5c2a] to-[#352b12]',
  investment: 'from-[#315a5c] to-[#152b2d]',
  loan: 'from-[#604452] to-[#2c1d25]',
};

export function AccountDialog({
  account,
  start,
  onClose,
}: {
  account?: Account;
  /** Le prime scelte per un conto nuovo. */
  start?: Pick<AccountInput, 'name' | 'kind' | 'ownerId'>;
  onClose: () => void;
}) {
  const { accounts, act, automation, members, reload } = useStore();
  const memberOptions = useMemberOptions('Tutta la famiglia');
  const [name, setName] = useState(account?.name ?? start?.name ?? '');
  const [kind, setKind] = useState<AccountInput['kind']>(
    account?.kind ?? start?.kind ?? 'bank',
  );
  const [bank, setBank] = useState(account?.bank ?? '');
  const [otherBanks, setOtherBanks] = useState<string[]>();
  const [debitAccountId, setDebitAccountId] = useState(
    account?.debitAccountId ?? '',
  );
  const [ownerId, setOwnerId] = useState(
    account?.ownerId ?? start?.ownerId ?? '',
  );
  const [balance, setBalance] = useState(
    account ? fieldEuro(account.balance) : '0,00',
  );
  const [isin, setIsin] = useState(account?.isin ?? '');
  const [nominal, setNominal] = useState(
    account?.nominal ? fieldEuro(account.nominal) : '',
  );
  const [archived, setArchived] = useState(account?.archived ?? false);
  const [inChildName, setInChildName] = useState(account?.inChildName ?? null);
  const [deleting, setDeleting] = useState(false);

  const owner = members.find((item) => item.id === ownerId);
  const child = owner?.child;
  const debited = kind === 'card' || kind === 'loan';
  /** Il saldo lo dà la banca: a mano si può solo sbagliare. */
  const fromBank =
    (kind === 'bank' || kind === 'savings') &&
    automation.bankAccounts.some(
      (item) => item.accountId === account?.id && item.balance !== null,
    );
  const knownBanks = [
    ...new Set([...BANKS, ...(otherBanks ?? []), ...(bank ? [bank] : [])]),
  ];
  const chooseBank = async (value: string) => {
    if (value !== OTHER_BANKS) return setBank(value);
    try {
      setOtherBanks(await api<string[]>('GET', '/bank/list'));
      toast.add({
        type: 'success',
        title: 'Elenco completo: ora scegli la tua banca',
      });
    } catch (cause) {
      toast.add({
        type: 'error',
        title: 'Non riesco a leggere l’elenco delle banche',
        description: (cause as Error).message,
      });
    }
  };

  if (deleting && account)
    return (
      <ConfirmDialog
        title={`Eliminare ${account.name}?`}
        description="Il conto non ha movimenti. Una volta eliminato non si può recuperare."
        confirmLabel="Elimina"
        onConfirm={() =>
          act(() => api('DELETE', `/accounts/${account.id}`), 'Conto eliminato')
        }
        onClose={onClose}
      />
    );
  return (
    <FormDialog
      title={account ? 'Modifica conto' : 'Nuovo conto'}
      onSubmit={async () => {
        const cents = parseEuro(balance);
        if (cents === undefined)
          throw new Error('Scrivi il saldo, per esempio 1.250,00 oppure -30.');
        const quoted = kind === 'investment' && isin.trim() !== '';
        const face = quoted ? parseEuro(nominal) : null;
        if (face === undefined || (face !== null && face <= 0))
          throw new Error('Scrivi il valore nominale, per esempio 10.000,00.');
        const fields = {
          name,
          kind,
          bank: bank || null,
          ownerId: ownerId || null,
          archived,
          isin: quoted ? isin : null,
          nominal: face,
          debitAccountId: debited ? debitAccountId || null : null,
          inChildName: child ? inChildName : null,
        };
        if (account)
          await api('PUT', `/accounts/${account.id}`, {
            ...fields,
            // Si scrive il saldo di oggi, e solo se è cambiato: quello di
            // partenza lo ricava il server dai movimenti che ha in quel momento.
            ...changedBalance(cents, account.balance),
          } satisfies AccountUpdate);
        else
          await api('POST', '/accounts', {
            ...fields,
            openingBalance: cents,
          } satisfies AccountInput);
        await reload();
      }}
      onClose={onClose}
      footer={
        account && !account.count ? (
          <Button
            type="button"
            variant="destructive"
            className="md:mr-auto"
            onClick={() => setDeleting(true)}
          >
            <Trash2 aria-hidden="true" />
            Elimina
          </Button>
        ) : null
      }
    >
      <TextField
        label="Nome"
        value={name}
        onChange={setName}
        maxLength={80}
        placeholder="Conto Famiglia, Personale, Carta, Contanti…"
        required
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ChoiceField
          label="Tipo"
          options={ACCOUNT_KINDS.map((value) => ({
            value,
            label: ACCOUNT_KIND_LABELS[value],
          }))}
          value={kind}
          onChange={(value) => setKind(value as AccountInput['kind'])}
        />
        <ChoiceField
          label="Banca"
          options={[
            { value: '', label: 'Nessuna' },
            ...knownBanks.map((value) => ({ value, label: value })),
            ...(automation.bankApp && !otherBanks
              ? [{ value: OTHER_BANKS, label: 'Mostra altre banche…' }]
              : []),
          ]}
          value={bank}
          onChange={(value) => void chooseBank(value)}
        />
        <ChoiceField
          label="Intestato a"
          options={memberOptions}
          value={ownerId}
          onChange={setOwnerId}
        />
        <TextField
          label="Saldo attuale (€)"
          value={balance}
          onChange={setBalance}
          inputMode="decimal"
          disabled={fromBank}
          required
        />
      </div>
      {child ? (
        <ChoiceField
          label="Di chi sono questi soldi?"
          description="I totali non cambiano. Serve se un giorno li usate."
          options={[
            { value: '', label: 'Non indicato' },
            {
              value: 'child',
              label: `Di ${owner.name}: il conto è a suo nome`,
            },
            { value: 'parents', label: 'Nostri, messi da parte' },
          ]}
          value={inChildName === null ? '' : inChildName ? 'child' : 'parents'}
          onChange={(value) => setInChildName(value ? value === 'child' : null)}
        />
      ) : null}
      {debited ? (
        <ChoiceField
          label="Addebito su"
          options={[
            { value: '', label: 'Non indicato' },
            ...accounts
              .filter((item) => item.kind === 'bank' && item.id !== account?.id)
              .map((item) => ({ value: item.id, label: item.name })),
          ]}
          value={debitAccountId}
          onChange={setDebitAccountId}
        />
      ) : null}
      {kind === 'investment' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="Codice ISIN del BTP (facoltativo)"
            value={isin}
            onChange={setIsin}
            maxLength={12}
            placeholder="IT0001234567"
          />
          <TextField
            label="Valore nominale (€)"
            value={nominal}
            onChange={setNominal}
            inputMode="decimal"
          />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {fromBank
          ? 'Il saldo segue quello della banca.'
          : (BALANCE_HINTS[kind] ??
            'Il saldo comprende i movimenti già inseriti. Se importi un periodo passato, controllalo di nuovo dopo l’importazione.')}
        {child ? ' È di un figlio: resta fuori dai totali della famiglia.' : ''}
      </p>
      {account ? (
        <CheckField
          label="Archiviato"
          hint="Va in fondo all’elenco e non si propone per i nuovi movimenti. Il suo saldo conta ancora."
          checked={archived}
          onChange={setArchived}
        />
      ) : null}
    </FormDialog>
  );
}

/** L'ordine vale anche nei menu in cui si sceglie un conto. */
function OrderDialog({ onClose }: { onClose: () => void }) {
  const { accounts, reload } = useStore();
  const [order, setOrder] = useState(() =>
    accounts.filter((item) => !item.archived),
  );
  const move = (index: number, step: -1 | 1) => {
    const next = [...order];
    [next[index], next[index + step]] = [next[index + step]!, next[index]!];
    setOrder(next);
  };
  return (
    <FormDialog
      title="Ordina conti e carte"
      description="Vale qui e ogni volta che scegli un conto."
      onSubmit={async () => {
        await api('PUT', '/accounts/order', {
          ids: order.map((item) => item.id),
        });
        await reload();
      }}
      onClose={onClose}
    >
      <ol className="divide-y">
        {order.map((item, index) => {
          const Icon = KIND_ICONS[item.kind];
          return (
            <li key={item.id} className="flex items-center gap-3 py-1.5">
              <Icon
                aria-hidden="true"
                className="size-5 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={`Sposta più in alto ${item.name}`}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={`Sposta più in basso ${item.name}`}
                disabled={index === order.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ol>
    </FormDialog>
  );
}

function Coverage({ accountId }: { accountId: string }) {
  const { imports } = useStore();
  const ranges = mergeRanges(
    imports.filter((item) => item.accountId === accountId),
  );
  if (!ranges.length) return null;
  const gaps = rangeGaps(ranges);
  return (
    <p className="text-xs">
      Movimenti dal {dateIt(ranges[0]!.from)} al {dateIt(ranges.at(-1)!.to)}.
      {gaps.length
        ? ` Mancano i giorni: ${gaps
            .map((gap) => `${dateIt(gap.from)} – ${dateIt(gap.to)}`)
            .join(', ')}.`
        : ''}
    </p>
  );
}

/** Il microchip delle carte originali. */
function CardChip() {
  return (
    <svg
      viewBox="0 0 44 34"
      aria-hidden="true"
      className="h-6 w-8 shrink-0 @max-[15rem]:hidden"
    >
      <rect width="44" height="34" rx="5" fill="#C9963A" />
      <rect x="14" width="16" height="34" fill="#B8852A" />
      <rect y="11" width="44" height="12" fill="#B8852A" />
      <rect x="14" y="11" width="16" height="12" fill="#E0B060" />
    </svg>
  );
}

/** Un conto come carta di pagamento; toccandola si aprono i suoi movimenti o l'andamento. */
function AccountCard({
  account,
  owner,
  onEdit,
}: {
  account: Account;
  /** Solo quando non è già nel titolo del gruppo. */
  owner?: string;
  onEdit: () => void;
}) {
  const { automation } = useStore();
  const Icon = KIND_ICONS[account.kind];
  const brand = account.bank ? BANK_BRANDS[account.bank] : undefined;
  return (
    <div
      className={cn(
        // Sul telefono è alta quanto ciò che contiene.
        '@container relative isolate flex min-w-0 md:min-h-40 flex-col justify-between overflow-hidden rounded-2xl bg-linear-to-br gap-1 px-4 py-2.5 md:gap-3 md:py-4 text-[#f4f0e4] shadow-sm has-[[data-open-account]:focus-visible]:outline-2 has-[[data-open-account]:focus-visible]:outline-offset-2 has-[[data-open-account]:focus-visible]:outline-ring',
        brand?.card ?? KIND_CARDS[account.kind],
        // Grigia, ma con le scritte ben leggibili.
        account.archived && 'grayscale',
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-16 -right-16 -z-10 size-52 rounded-full bg-white/10 blur-xl"
      />
      <div className="flex items-start gap-3">
        {account.kind === 'bank' || account.kind === 'card' ? (
          <CardChip />
        ) : (
          <Icon
            aria-hidden="true"
            className="mt-0.5 size-6 shrink-0 @max-[15rem]:hidden"
          />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 leading-6 font-semibold wrap-anywhere">
            {account.name}
          </h3>
          <p className="truncate text-xs">
            {ACCOUNT_KIND_LABELS[account.kind]}
            {owner ? ` · ${owner}` : ''}
            {byHand(account, automation) && !account.archived
              ? ' · a mano'
              : ''}
          </p>
        </div>
        {brand ? (
          <img
            src={brand.logo}
            alt=""
            className={cn('mt-0.5 w-auto @max-[15rem]:hidden', brand.logoClass)}
          />
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Modifica ${account.name}`}
          className="relative z-10 -mt-1 -mr-3 text-current hover:bg-white/10 hover:text-current"
          onClick={onEdit}
        >
          <Pencil aria-hidden="true" />
        </Button>
      </div>
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <p className="text-2xl leading-tight font-semibold tracking-tight tabular-nums @max-[15rem]:text-[12cqw]">
            <Amount cents={account.balance} living />
          </p>
          <button
            type="button"
            data-open-account=""
            aria-label={`${account.name}: ${account.kind === 'investment' ? 'andamento' : movements(account.count)}`}
            className="-my-1.5 flex min-h-[2.75rem] items-center text-sm outline-none after:absolute after:inset-0 after:cursor-pointer"
            onClick={() =>
              navigate(
                account.kind === 'investment'
                  ? '/patrimonio'
                  : `/movimenti?conto=${account.id}`,
              )
            }
          >
            {account.kind === 'investment'
              ? 'Andamento'
              : movements(account.count)}
            <ChevronRight aria-hidden="true" className="-mr-1 size-4" />
          </button>
        </div>
        <SpendableNote account={account} />
        <Coverage accountId={account.id} />
        <SourceNote account={account} />
        {account.quotedAt ? (
          <p className="text-xs">
            Prezzo di Borsa letto il {dateIt(account.quotedAt.slice(0, 10))}.
          </p>
        ) : null}
      </div>
    </div>
  );
}

const CARD_GRID =
  'grid grid-cols-1 gap-2.5 md:grid-cols-2 md:gap-5 lg:grid-cols-3';

/** I conti archiviati, chiusi in fondo: si aprono con un tocco. */
function ArchivedAccounts({
  accounts,
  onEdit,
}: {
  accounts: Account[];
  onEdit: (account: Account) => void;
}) {
  const { members } = useStore();
  const [open, setOpen] = useState(false);
  const left = balances(accounts).net;
  return (
    <section aria-label="Conti archiviati">
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-[2.75rem] w-full items-center gap-2 rounded-lg text-left text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen(!open)}
      >
        <Archive aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          Archiviati ({accounts.length})
          {left ? (
            <>
              {' '}
              · <Amount cents={left} />
            </>
          ) : null}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-5 shrink-0 transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      {open ? (
        <div className={cn(CARD_GRID, 'pt-2')}>
          {accounts.map((account) => (
            <AccountCard
              key={account.id}
              account={account}
              owner={ownerName(members, account.ownerId)}
              onEdit={() => onEdit(account)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function Accounts() {
  const { accounts, automation, me, members } = useStore();
  const { groups, archived } = groupAccounts(accounts, members, me.id);
  const { available, net } = balances(inScope(accounts, FAMILY));
  const [dialog, setDialog] = useState<{ account?: Account }>();
  const [transferring, setTransferring] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [wizard, setWizard] = useState<{ replaceKey?: boolean }>();
  const connectLabel = useConnectLabel();
  const connect = () => setWizard({});
  return (
    <>
      <PageHeader
        title="Conti"
        actions={[
          {
            label: 'Nuovo conto',
            icon: Plus,
            onClick: () => setDialog({}),
          },
          {
            label: 'Collega una banca',
            icon: Landmark,
            onClick: connect,
          },
          {
            label: 'Trasferimento',
            icon: ArrowLeftRight,
            disabled: accounts.length < 2,
            onClick: () => setTransferring(true),
          },
          {
            label: 'Ordina',
            icon: ArrowUpDown,
            disabled: accounts.filter((item) => !item.archived).length < 2,
            onClick: () => setOrdering(true),
          },
        ]}
      />
      {accounts.length ? (
        <>
          <div className="md:hidden">
            <RoomyStats>
              <StatGroup label="Saldi">
                <StatCard
                  wide
                  hero
                  title="Saldo di oggi"
                  icon={WalletCards}
                  value={<Amount cents={available} living />}
                >
                  {net === available ? null : (
                    <>
                      Con gli investimenti, meno i debiti:{' '}
                      <Amount cents={net} />
                    </>
                  )}
                </StatCard>
                <BankStatus
                  onConnect={connect}
                  className="col-span-2 border-t px-4"
                />
              </StatGroup>
            </RoomyStats>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 max-md:hidden">
            <p className="text-sm text-muted-foreground">
              Saldo di oggi <Amount cents={available} />
              {net === available ? null : (
                <>
                  {' '}
                  · Con gli investimenti, meno i debiti <Amount cents={net} />
                </>
              )}
            </p>
            <BankStatus onConnect={connect} className="-mx-2 rounded-lg px-2" />
          </div>
          {groups.map((group) => {
            const id = `di-${group.ownerId ?? 'famiglia'}`;
            return (
              <section
                key={id}
                {...(groups.length > 1
                  ? { 'aria-labelledby': id }
                  : { 'aria-label': 'Conti' })}
              >
                {groups.length > 1 ? (
                  <h2
                    id={id}
                    className="pb-2 text-lg font-semibold md:pt-2 md:pb-3"
                  >
                    {group.name}
                    {group.child ? (
                      <span className="block text-sm font-normal text-muted-foreground">
                        <Amount cents={balances(group.owned).net} />, non
                        compresi nei vostri totali
                      </span>
                    ) : null}
                  </h2>
                ) : null}
                <div className={CARD_GRID}>
                  {group.accounts.map((account) => (
                    <AccountCard
                      key={account.id}
                      account={account}
                      {...(groups.length > 1 ? {} : { owner: group.name })}
                      onEdit={() => setDialog({ account })}
                    />
                  ))}
                </div>
              </section>
            );
          })}
          {groups.some((group) =>
            group.accounts.some((account) => byHand(account, automation)),
          ) ? (
            <p className="text-sm text-muted-foreground">
              «A mano»: conto non collegato a una banca. Si aggiorna con gli
              estratti conto o scrivendo i movimenti.
            </p>
          ) : null}
          {archived.length ? (
            <ArchivedAccounts
              accounts={archived}
              onEdit={(account) => setDialog({ account })}
            />
          ) : null}
        </>
      ) : (
        <EmptyState
          icon={WalletCards}
          title="Nessun conto"
          description="Crea un conto per ogni posto in cui tieni denaro: conto corrente, carta, contanti. Oppure collega la banca: i movimenti arrivano da soli. Tutta la famiglia vede tutti i conti."
        >
          <div className="grid w-full gap-2.5 sm:w-auto sm:grid-cols-2">
            <Button onClick={() => setDialog({})}>
              <Plus aria-hidden="true" />
              Crea un conto
            </Button>
            <Button variant="outline" onClick={connect}>
              <Landmark aria-hidden="true" />
              {connectLabel}
            </Button>
          </div>
        </EmptyState>
      )}
      <BankConnections onConnect={setWizard} />
      {wizard ? (
        <BankWizard {...wizard} onClose={() => setWizard(undefined)} />
      ) : null}
      {dialog ? (
        <AccountDialog {...dialog} onClose={() => setDialog(undefined)} />
      ) : null}
      {transferring ? (
        <TransferDialog onClose={() => setTransferring(false)} />
      ) : null}
      {ordering ? <OrderDialog onClose={() => setOrdering(false)} /> : null}
    </>
  );
}
