import { useState } from 'react';
import { LogOut, Pencil } from 'lucide-react';
import { totals } from '@domain/summary';
import { Amount } from '@/components/Amount';
import { FormDialog, PageHeader, TextField } from '@/components/shared';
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

export function Family() {
  const { counted, me, members, year } = useStore();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <PageHeader title="Famiglia">
        <Button
          variant="outline"
          onClick={() => location.assign('/cdn-cgi/access/logout')}
        >
          <LogOut aria-hidden="true" />
          Esci
        </Button>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>Persone</CardTitle>
          <CardDescription>
            Chi può entrare si decide in Cloudflare Access. Una persona compare
            qui dopo il suo primo accesso.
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
                    ) : null}
                  </span>
                  <span className="block text-xs break-all text-muted-foreground">
                    {member.email}
                  </span>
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
        </CardContent>
      </Card>
      {editing ? <NameDialog onClose={() => setEditing(false)} /> : null}
    </>
  );
}
