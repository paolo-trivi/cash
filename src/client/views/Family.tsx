import { useState } from 'react';
import { LogOut, Pencil, Trash2, UserPlus } from 'lucide-react';
import type { HolderInput, Member } from '@domain/model';
import { totals } from '@domain/summary';
import { Amount } from '@/components/Amount';
import {
  ConfirmDialog,
  FormDialog,
  PageHeader,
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
import { navigate } from '@/lib/router';
import { useStore } from '@/lib/store';

function NameDialog({ onClose }: { onClose: () => void }) {
  const { me, reload } = useStore();
  const [name, setName] = useState(me.name);
  return (
    <FormDialog
      title="Il tuo nome"
      onSubmit={async () => {
        await api('PUT', '/me', { name });
        await reload();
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
    </FormDialog>
  );
}

/** Una persona che non è ancora entrata in Cash ma ha conti o carte intestati. */
function HolderDialog({
  member,
  onClose,
}: {
  member?: Member;
  onClose: () => void;
}) {
  const { accounts, act, members, reload } = useStore();
  const [name, setName] = useState(member?.name ?? '');
  const [email, setEmail] = useState(member?.pendingEmail ?? '');
  const [accountIds, setAccountIds] = useState(() =>
    member
      ? accounts
          .filter((item) => item.ownerId === member.id)
          .map((item) => item.id)
      : [],
  );
  const [deleting, setDeleting] = useState(false);
  const typed = email.trim().toLowerCase();
  // È entrata prima che si indicasse l'email: le due voci si uniscono.
  const twin = member && members.find((item) => item.email === typed);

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
      description="Serve a intestarle conti e carte, anche se non usa Cash."
      submitLabel={twin ? `Unisci a ${twin.name}` : undefined}
      onSubmit={async () => {
        const input: HolderInput = {
          name,
          email: typed || null,
          merge: Boolean(twin),
          accountIds,
        };
        if (member) await api('PUT', `/members/${member.id}`, input);
        else await api('POST', '/members', input);
        await reload();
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
      <TextField
        label="Nome"
        value={name}
        onChange={setName}
        maxLength={80}
        required
        autoFocus={!member}
      />
      <TextField
        label="Email con cui entrerà (facoltativa)"
        description={
          twin
            ? `${twin.name} usa già questa email. Conti e pagamenti di ${member.name} passeranno a ${twin.name}, e resterà una sola voce. Non si può annullare.`
            : 'Al primo accesso ritroverà i suoi conti. Per farla entrare, autorizza la stessa email anche in Cloudflare Access.'
        }
        type="email"
        value={email}
        onChange={setEmail}
        maxLength={200}
      />
      {accounts.length ? (
        <fieldset className="grid gap-4">
          <legend className="mb-3 text-sm font-medium">
            Conti e carte intestati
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
  const { accounts, counted, me, members, year } = useStore();
  const [editing, setEditing] = useState(false);
  const [holder, setHolder] = useState<{ member?: Member }>();
  return (
    <>
      <PageHeader
        title="Famiglia"
        actions={[
          {
            label: 'Esci',
            icon: LogOut,
            onClick: () => location.assign('/cdn-cgi/access/logout'),
          },
        ]}
      />
      <Card>
        <CardHeader>
          <CardTitle>Persone</CardTitle>
          <CardDescription>
            Aggiungi chi ha un conto o una carta. Chi può entrare in Cash si
            decide invece in Cloudflare Access, e compare qui dopo il primo
            accesso.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {members.map((member) => (
              <li
                key={member.id}
                className="flex flex-wrap items-center gap-3 py-3"
              >
                <span className="min-w-40 flex-1">
                  <span className="flex items-center gap-2 font-medium">
                    {member.name}
                    {member.id === me.id ? (
                      <>
                        <Badge variant="secondary">Tu</Badge>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Modifica il tuo nome"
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
                        ? `${member.pendingEmail} · deve ancora entrare`
                        : 'Non entra in Cash')}
                  </span>
                  {accounts.some((item) => item.ownerId === member.id) ? (
                    <span className="block text-xs text-muted-foreground">
                      {accounts
                        .filter((item) => item.ownerId === member.id)
                        .map((item) => item.name)
                        .join(', ')}
                    </span>
                  ) : null}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate(`/movimenti?persona=${member.id}`)}
                >
                  Pagati nel {year}:{' '}
                  <Amount
                    cents={
                      totals(
                        counted.filter((item) => item.paidBy === member.id),
                      ).expense
                    }
                  />
                </Button>
              </li>
            ))}
          </ul>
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
      {editing ? <NameDialog onClose={() => setEditing(false)} /> : null}
      {holder ? (
        <HolderDialog {...holder} onClose={() => setHolder(undefined)} />
      ) : null}
    </>
  );
}
