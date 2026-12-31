import { useState } from 'react';
import {
  ArrowLeftRight,
  Banknote,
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
import { mergeRanges, rangeGaps } from '@domain/dates';
import {
  ACCOUNT_KINDS,
  BANKS,
  type Account,
  type AccountInput,
  type Bank,
} from '@domain/model';
import { parseEuro, plainEuro } from '@domain/money';
import { balances } from '@domain/summary';
import finecoLogo from '@/assets/banks/fineco.svg';
import revolutLogo from '@/assets/banks/revolut.svg';
import { Amount } from '@/components/Amount';
import { AutomationCard } from '@/components/AutomationCard';
import {
  ChoiceField,
  ConfirmDialog,
  EmptyState,
  FormDialog,
  PageHeader,
  TextField,
  useMemberOptions,
} from '@/components/shared';
import { StatCard, StatGroup } from '@/components/StatCard';
import { CheckField } from '@/components/TransactionDialog';
import { TransferDialog } from '@/components/TransferDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useIsMobile } from '@/hooks/use-mobile';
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
    'Scrivi il valore di mercato. Con codice ISIN e nominale, il valore di un BTP segue ogni giorno la quotazione di Borsa Italiana.',
  loan: 'Scrivi il debito residuo con il segno meno, per esempio -43000,00.',
};
const BANK_LOGOS: Partial<Record<Bank, string>> = {
  Fineco: finecoLogo,
  Revolut: revolutLogo,
};

function AccountDialog({
  account,
  onClose,
}: {
  account?: Account;
  onClose: () => void;
}) {
  const { act, reload } = useStore();
  const memberOptions = useMemberOptions('Tutta la famiglia');
  const [name, setName] = useState(account?.name ?? '');
  const [kind, setKind] = useState<AccountInput['kind']>(
    account?.kind ?? 'bank',
  );
  const [bank, setBank] = useState(account?.bank ?? '');
  const [ownerId, setOwnerId] = useState(account?.ownerId ?? '');
  const [balance, setBalance] = useState(
    account ? plainEuro(account.balance) : '0,00',
  );
  const [isin, setIsin] = useState(account?.isin ?? '');
  const [nominal, setNominal] = useState(
    account?.nominal ? plainEuro(account.nominal) : '',
  );
  const [archived, setArchived] = useState(account?.archived ?? false);
  const [deleting, setDeleting] = useState(false);

  if (deleting && account)
    return (
      <ConfirmDialog
        title={`Eliminare ${account.name}?`}
        description="Il conto non ha movimenti. L’operazione non si può annullare."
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
          throw new Error('Scrivi il saldo, per esempio 1250,00 oppure -30.');
        const quoted = kind === 'investment' && isin.trim() !== '';
        const face = quoted ? parseEuro(nominal) : null;
        if (face === undefined || (face !== null && face <= 0))
          throw new Error('Scrivi il valore nominale, per esempio 10000,00.');
        const input: AccountInput = {
          name,
          kind,
          bank: (bank || null) as Bank | null,
          ownerId: ownerId || null,
          // Si scrive il saldo di oggi; quello iniziale si ricava dai movimenti.
          openingBalance:
            cents - (account ? account.balance - account.openingBalance : 0),
          archived,
          isin: quoted ? isin : null,
          nominal: face,
        };
        if (account) await api('PUT', `/accounts/${account.id}`, input);
        else await api('POST', '/accounts', input);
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
      <div className="grid gap-4 sm:grid-cols-2">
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
          label="Banca per l’importazione"
          options={[
            { value: '', label: 'Nessuna' },
            ...BANKS.map((value) => ({ value, label: value })),
          ]}
          value={bank}
          onChange={setBank}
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
          required
        />
      </div>
      {kind === 'investment' ? (
        <div className="grid gap-4 sm:grid-cols-2">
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
        {BALANCE_HINTS[kind] ??
          'Il saldo comprende i movimenti già inseriti. Se importi un periodo passato, controllalo di nuovo dopo l’importazione.'}
      </p>
      {account ? (
        <CheckField
          label="Archiviato: non si propone per i nuovi movimenti"
          checked={archived}
          onChange={setArchived}
        />
      ) : null}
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
    <p className="text-xs text-muted-foreground">
      Estratti importati dal {dateIt(ranges[0]!.from)} al{' '}
      {dateIt(ranges.at(-1)!.to)}.
      {gaps.length
        ? ` Mancano: ${gaps
            .map((gap) => `${dateIt(gap.from)} – ${dateIt(gap.to)}`)
            .join(', ')}.`
        : ''}
    </p>
  );
}

export function Accounts() {
  const isMobile = useIsMobile();
  const { accounts, members } = useStore();
  const { available, net } = balances(accounts);
  const [dialog, setDialog] = useState<{ account?: Account }>();
  const [transferring, setTransferring] = useState(false);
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
            label: 'Trasferimento',
            icon: ArrowLeftRight,
            disabled: accounts.length < 2,
            onClick: () => setTransferring(true),
          },
        ]}
      />
      {accounts.length ? (
        <>
          <div className="md:hidden">
            <StatGroup label="Saldi">
              <StatCard
                wide
                hero
                title="Disponibile"
                icon={WalletCards}
                value={<Amount cents={available} />}
              >
                {net === available ? null : (
                  <>
                    Patrimonio con investimenti e debiti: <Amount cents={net} />
                  </>
                )}
              </StatCard>
            </StatGroup>
          </div>
          <p className="text-sm text-muted-foreground max-md:hidden">
            Disponibile <Amount cents={available} />
            {net === available ? null : (
              <>
                {' '}
                · Patrimonio con investimenti e debiti <Amount cents={net} />
              </>
            )}
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
            {accounts.map((account) => {
              const Icon = KIND_ICONS[account.kind];
              const logo = account.bank ? BANK_LOGOS[account.bank] : undefined;
              const owner = members.find((item) => item.id === account.ownerId);
              return (
                <Card key={account.id} className="max-md:gap-2 max-md:pb-2">
                  <CardHeader>
                    <CardTitle className="flex min-w-0 items-center gap-2">
                      {logo ? (
                        <img src={logo} alt="" className="size-5 rounded-sm" />
                      ) : (
                        <Icon aria-hidden="true" className="size-5" />
                      )}
                      <span className="min-w-0 truncate">{account.name}</span>
                    </CardTitle>
                    <CardDescription>
                      {ACCOUNT_KIND_LABELS[account.kind]} ·{' '}
                      {owner?.name ?? 'Famiglia'}
                    </CardDescription>
                    <CardAction>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Modifica ${account.name}`}
                        onClick={() => setDialog({ account })}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                    </CardAction>
                  </CardHeader>
                  <CardContent className="grid gap-2 max-md:flex max-md:flex-wrap max-md:items-center max-md:justify-between max-md:gap-x-2 max-md:gap-y-0 max-md:*:[p]:not-first:w-full max-md:*:[p]:not-first:pb-2">
                    <p className="text-2xl font-semibold tracking-tight tabular-nums">
                      <Amount cents={account.balance} />
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        variant={isMobile ? 'ghost' : 'outline'}
                        size="sm"
                        className="max-md:-mr-3 max-md:text-muted-foreground"
                        onClick={() =>
                          navigate(`/movimenti?conto=${account.id}`)
                        }
                      >
                        {movements(account.count)}
                        <ChevronRight
                          aria-hidden="true"
                          className="md:hidden"
                        />
                      </Button>
                      {account.archived ? (
                        <Badge variant="secondary">Archiviato</Badge>
                      ) : null}
                    </div>
                    <Coverage accountId={account.id} />
                    {account.quotedAt ? (
                      <p className="text-xs text-muted-foreground">
                        Quotazione letta il{' '}
                        {dateIt(account.quotedAt.slice(0, 10))}.
                      </p>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <AutomationCard />
        </>
      ) : (
        <EmptyState
          icon={WalletCards}
          title="Nessun conto"
          description="Crea un conto per ogni posto in cui tieni denaro: conto corrente, carta, contanti. Tutti i membri vedono tutti i conti."
        />
      )}
      {dialog ? (
        <AccountDialog {...dialog} onClose={() => setDialog(undefined)} />
      ) : null}
      {transferring ? (
        <TransferDialog onClose={() => setTransferring(false)} />
      ) : null}
    </>
  );
}
