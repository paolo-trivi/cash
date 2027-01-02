import { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  LogOut,
  Pencil,
  PiggyBank,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { ageText, localDate } from '@domain/dates';
import type {
  AccessState,
  HolderInput,
  Member,
  MemberInput,
} from '@domain/model';
import { FAMILY, scopeOf, scopes } from '@domain/owners';
import { balances, totals } from '@domain/summary';
import { Amount } from '@/components/Amount';
import {
  ChoiceField,
  ConfirmDialog,
  FormDialog,
  PageHeader,
  Segmented,
  TextField,
} from '@/components/shared';
import { CheckField } from '@/components/TransactionDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { api } from '@/lib/api';
import { disablePush } from '@/lib/push';
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';
import { AccountDialog } from './Accounts';

/** Un totale della persona: toccandolo si vedono i movimenti che lo fanno. */
function TotalRow({
  label,
  cents,
  to,
}: {
  label: string;
  cents: number;
  to: string;
}) {
  return (
    <a
      href={to}
      className="-mx-2 flex min-h-[2.75rem] basis-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-sm outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring active:bg-muted/60"
      onClick={(event) => {
        event.preventDefault();
        navigate(to);
      }}
    >
      <span className="min-w-0 flex-1 text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">
        <Amount cents={cents} />
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
    </a>
  );
}

/** Facoltativa: chi non la scrive non perde nulla. */
function BirthDateField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <TextField
      label="Data di nascita (facoltativa)"
      description="Serve a mostrare l’età. La vede chi entra in Cash."
      type="date"
      min="1900-01-01"
      max={localDate()}
      value={value}
      onChange={onChange}
    />
  );
}

function ProfileDialog({ onClose }: { onClose: () => void }) {
  const { accounts, me, members, reload, setScope } = useStore();
  const [name, setName] = useState(me.name);
  const [birthDate, setBirthDate] = useState(me.birthDate ?? '');
  const people = scopes(accounts, members);
  const mine = scopeOf(me.id);
  const options = [
    { value: FAMILY, label: 'Famiglia' },
    ...people.map((item) =>
      item.value === mine ? { ...item, label: 'I miei conti' } : item,
    ),
  ];
  const before = options.some((item) => item.value === me.home)
    ? me.home
    : FAMILY;
  const [home, setHome] = useState(before);
  return (
    <FormDialog
      title="Il tuo profilo"
      onSubmit={async () => {
        const changed = home !== before;
        await api('PUT', '/me', {
          name,
          birthDate: birthDate || null,
          ...(changed ? { home } : {}),
        } satisfies MemberInput);
        await reload();
        if (changed) setScope(home);
      }}
      onClose={onClose}
    >
      <TextField
        label="Nome"
        value={name}
        onChange={setName}
        maxLength={80}
        required
      />
      <BirthDateField value={birthDate} onChange={setBirthDate} />
      {people.length ? (
        <ChoiceField
          label="Apri Cash su"
          description={
            home
              ? 'Vale per te, su ogni dispositivo. I budget si vedono scegliendo Famiglia.'
              : 'Vale per te, su ogni dispositivo.'
          }
          options={options}
          value={home}
          onChange={setHome}
        />
      ) : null}
    </FormDialog>
  );
}

/** Chi entra, o non entra più, in Cash: l'indirizzo si rilegge prima di confermare. */
interface AccessChange {
  id: string;
  name: string;
  email: string;
  allow: boolean;
}

function AccessDialog({
  change: { id, name, email, allow },
  onDone,
  onClose,
}: {
  change: AccessChange;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const { act } = useStore();
  return (
    <ConfirmDialog
      title={allow ? `Far entrare ${name}?` : `Togliere l’accesso a ${name}?`}
      description={
        allow
          ? `Chi usa ${email} vedrà e potrà modificare tutti i conti della famiglia. Controlla bene l’indirizzo.`
          : `${email} non potrà più entrare, da subito. I suoi conti e i suoi movimenti restano, e le banche che ha collegato continuano ad aggiornarsi.`
      }
      confirmLabel={allow ? 'Fai entrare' : 'Togli accesso'}
      variant={allow ? 'default' : 'destructive'}
      onConfirm={async () => {
        await act(
          () =>
            allow
              ? api('PUT', `/members/${id}/access`, { email })
              : api('POST', `/members/${id}/access/revoke`, { email }),
          allow ? `${name} può entrare in Cash` : 'Accesso tolto',
        );
        await onDone();
      }}
      onClose={onClose}
    />
  );
}

/** Una persona che non è ancora entrata in Cash ma ha conti o carte intestati. */
function HolderDialog({
  member,
  access,
  onInvite,
  onClose,
}: {
  member?: Member;
  access?: AccessState;
  /** Salvata un'email nuova, chi amministra può farla entrare subito. */
  onInvite: (change: AccessChange) => void;
  onClose: () => void;
}) {
  const { accounts, act, members, reload } = useStore();
  const [name, setName] = useState(member?.name ?? '');
  const [child, setChild] = useState(member?.child ?? false);
  const [birthDate, setBirthDate] = useState(member?.birthDate ?? '');
  const [email, setEmail] = useState(member?.pendingEmail ?? '');
  const [accountIds, setAccountIds] = useState(() =>
    member
      ? accounts
          .filter((item) => item.ownerId === member.id)
          .map((item) => item.id)
      : [],
  );
  const [deleting, setDeleting] = useState(false);
  const typed = child ? '' : email.trim().toLowerCase();
  // È entrata prima che si indicasse l'email: le due voci si uniscono.
  const twin =
    member && typed ? members.find((item) => item.email === typed) : undefined;

  if (deleting && member)
    return (
      <ConfirmDialog
        title={`Eliminare ${member.name}?`}
        description="I suoi conti restano, intestati a tutta la famiglia. Se ha pagato dei movimenti o delle scadenze, non si può eliminare."
        confirmLabel="Elimina"
        onConfirm={() =>
          act(() => api('DELETE', `/members/${member.id}`), 'Persona eliminata')
        }
        onClose={onClose}
      />
    );
  return (
    <FormDialog
      title={member ? 'Modifica persona' : 'Aggiungi persona'}
      description={
        child
          ? 'I suoi soldi si vedono a parte e non entrano nei vostri totali. Li gestisce chi usa Cash.'
          : 'Serve a intestarle conti e carte, anche se non usa Cash.'
      }
      submitLabel={twin ? `Unisci a ${twin.name}` : undefined}
      onSubmit={async () => {
        const input: HolderInput = {
          name,
          email: typed || null,
          merge: Boolean(twin),
          child,
          birthDate: birthDate || null,
          accountIds,
        };
        const { id } = member
          ? (await api('PUT', `/members/${member.id}`, input), member)
          : await api<{ id: string }>('POST', '/members', input);
        await reload();
        if (access?.admin && typed && !twin && typed !== member?.pendingEmail)
          onInvite({ id, name: name.trim(), email: typed, allow: true });
      }}
      onClose={onClose}
      footer={
        member ? (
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
      <Segmented
        label="Tipo"
        hideLabel
        options={[
          { value: 'adult', label: 'Adulto' },
          { value: 'child', label: 'Figlio' },
        ]}
        value={child ? 'child' : 'adult'}
        onChange={(value) => setChild(value === 'child')}
      />
      <TextField
        label="Nome"
        value={name}
        onChange={setName}
        maxLength={80}
        required
        autoFocus={!member}
      />
      <BirthDateField value={birthDate} onChange={setBirthDate} />
      {child ? null : (
        <TextField
          label="Email con cui entrerà (facoltativa)"
          description={
            twin
              ? `${twin.name} usa già questa email. Conti e pagamenti di ${member?.name} passeranno a ${twin.name}, e resterà una sola voce. Non si può annullare.`
              : 'Al primo accesso ritroverà i suoi conti. ' +
                (access?.admin
                  ? 'Dopo aver salvato, potrai farla entrare.'
                  : access?.ready
                    ? 'Per farla entrare serve chi amministra Cash.'
                    : 'Per farla entrare, chi ha installato Cash deve autorizzare la stessa email in Cloudflare Access.')
          }
          type="email"
          value={email}
          onChange={setEmail}
          maxLength={200}
        />
      )}
      {accounts.length ? (
        <fieldset className="grid gap-4">
          <legend className="mb-3 text-sm font-medium">
            {child
              ? 'Conti già in Cash che sono suoi'
              : 'Conti e carte intestati'}
          </legend>
          {accounts.map((item) => {
            const owner = members.find(
              (entry) => entry.id === item.ownerId && entry.id !== member?.id,
            );
            return (
              <CheckField
                key={item.id}
                label={
                  owner ? `${item.name} (ora di ${owner.name})` : item.name
                }
                checked={accountIds.includes(item.id)}
                onChange={(checked) =>
                  setAccountIds((ids) =>
                    checked
                      ? [...ids, item.id]
                      : ids.filter((id) => id !== item.id),
                  )
                }
              />
            );
          })}
        </fieldset>
      ) : null}
    </FormDialog>
  );
}

export function Family() {
  const { accounts, categories, counted, me, members, year } = useStore();
  const [access, setAccess] = useState<AccessState>();
  const [accessError, setAccessError] = useState<string>();
  const [change, setChange] = useState<AccessChange>();
  const loadAccess = useCallback(
    () =>
      api<AccessState>('GET', '/access').then(
        (next) => {
          setAccess(next);
          setAccessError(undefined);
        },
        (cause: Error) => setAccessError(cause.message),
      ),
    [],
  );
  // Un'email cambiata o una persona in più cambiano anche gli accessi.
  useEffect(() => void loadAccess(), [loadAccess, members]);
  // «Il tuo profilo» in Altro porta qui con il pannello già aperto.
  const [editing, setEditing] = useState(() =>
    new URLSearchParams(location.search).has('profilo'),
  );
  const closeProfile = () => {
    setEditing(false);
    // Ricaricando la pagina non deve riaprirsi.
    if (location.search) history.replaceState(null, '', location.pathname);
  };
  const [holder, setHolder] = useState<{ member?: Member }>();
  const [saving, setSaving] = useState<Member>();
  return (
    <>
      <PageHeader title="Famiglia" />
      <Card>
        <CardHeader>
          <CardTitle>Persone</CardTitle>
          <CardDescription>
            Aggiungi chi ha un conto o una carta, e i figli che hanno soldi da
            parte.{' '}
            {access?.admin
              ? 'Con la sua email puoi anche farla entrare in Cash.'
              : access?.ready
                ? 'Chi può entrare in Cash lo decide chi lo amministra.'
                : 'Chi può entrare in Cash lo decide chi lo ha installato. La persona compare qui dopo il primo accesso.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {[...members]
              .sort((a, b) => Number(a.child) - Number(b.child))
              .map((member) => {
                const email = member.email ?? member.pendingEmail;
                const status = access?.members[member.id];
                return (
                  <li
                    key={member.id}
                    className="flex flex-wrap items-center gap-3 py-3"
                  >
                    <span className="min-w-40 flex-1 wrap-anywhere">
                      <span className="flex items-center gap-2 font-medium">
                        {member.name}
                        {member.id === me.id ? (
                          <>
                            <Badge variant="secondary">Tu</Badge>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Modifica il tuo profilo"
                              onClick={() => setEditing(true)}
                            >
                              <Pencil aria-hidden="true" />
                            </Button>
                          </>
                        ) : member.email === null ? (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Modifica ${member.name}`}
                            onClick={() => setHolder({ member })}
                          >
                            <Pencil aria-hidden="true" />
                          </Button>
                        ) : null}
                      </span>
                      <span className="block text-xs break-all text-muted-foreground">
                        {member.email ??
                          (member.pendingEmail
                            ? `${member.pendingEmail} · ${status === 'denied' ? 'non può ancora entrare' : 'deve ancora entrare'}`
                            : member.child
                              ? 'Figlio · soldi a parte'
                              : 'Non entra in Cash')}
                        {member.email && status === 'denied'
                          ? ' · accesso tolto'
                          : ''}
                      </span>
                      {member.birthDate ? (
                        <span className="block text-xs text-muted-foreground">
                          {ageText(member.birthDate, localDate())}
                        </span>
                      ) : null}
                      {accounts.some((item) => item.ownerId === member.id) ? (
                        <span className="block text-xs text-muted-foreground">
                          {accounts
                            .filter((item) => item.ownerId === member.id)
                            .map((item) => item.name)
                            .join(', ')}
                        </span>
                      ) : null}
                    </span>
                    {email && status ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setChange({
                            id: member.id,
                            name: member.name,
                            email,
                            allow: status === 'denied',
                          })
                        }
                      >
                        {status === 'denied' ? (
                          <UserCheck aria-hidden="true" />
                        ) : (
                          <UserX aria-hidden="true" />
                        )}
                        {status === 'denied' ? 'Fai entrare' : 'Togli accesso'}
                      </Button>
                    ) : null}
                    {member.child ? (
                      <>
                        {accounts.some((item) => item.ownerId === member.id) ? (
                          <TotalRow
                            label="Ha da parte"
                            cents={
                              balances(
                                accounts.filter(
                                  (item) => item.ownerId === member.id,
                                ),
                              ).net
                            }
                            to={`/movimenti?conto=${scopeOf(member.id)}`}
                          />
                        ) : null}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setSaving(member)}
                        >
                          <PiggyBank aria-hidden="true" />
                          Aggiungi soldi
                        </Button>
                      </>
                    ) : (
                      <TotalRow
                        label={`Ha pagato nel ${year}`}
                        cents={
                          totals(
                            counted.filter((item) => item.paidBy === member.id),
                            categories,
                          ).expense
                        }
                        // Lo stesso anno: lì si ritrova questa cifra.
                        to={`/movimenti?persona=${member.id}&periodo=${year}`}
                      />
                    )}
                  </li>
                );
              })}
          </ul>
          {accessError ? (
            <p role="alert" className="text-sm text-destructive">
              {accessError}
            </p>
          ) : null}
          <Button
            variant="outline"
            className="mt-3 max-md:w-full"
            onClick={() => setHolder({})}
          >
            <UserPlus aria-hidden="true" />
            Aggiungi persona
          </Button>
        </CardContent>
      </Card>
      <Button
        variant="outline"
        className="self-start max-md:w-full"
        // Chi esce non vuole più gli avvisi su questo dispositivo.
        onClick={() =>
          void disablePush()
            .catch(() => undefined)
            .then(() => location.assign('/cdn-cgi/access/logout'))
        }
      >
        <LogOut aria-hidden="true" />
        Esci da Cash
      </Button>
      {editing ? <ProfileDialog onClose={closeProfile} /> : null}
      {holder ? (
        <HolderDialog
          {...holder}
          access={access}
          onInvite={setChange}
          onClose={() => setHolder(undefined)}
        />
      ) : null}
      {saving ? (
        <AccountDialog
          start={{
            name: `Contanti ${saving.name}`,
            kind: 'cash',
            ownerId: saving.id,
          }}
          onClose={() => setSaving(undefined)}
        />
      ) : null}
      {change ? (
        <AccessDialog
          change={change}
          onDone={loadAccess}
          onClose={() => setChange(undefined)}
        />
      ) : null}
    </>
  );
}
