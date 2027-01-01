import { useId, useState } from 'react';
import { FormDialog, TextField } from '@/components/shared';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useStore } from '@/lib/store';

/** Ognuno carica la chiave della propria app di Enable Banking. */
export function BankAppDialog({ onClose }: { onClose: () => void }) {
  const { reload } = useStore();
  const fileId = useId();
  const [appId, setAppId] = useState('');
  const [file, setFile] = useState<File>();
  return (
    <FormDialog
      title="La tua chiave di Enable Banking"
      description="Serve una registrazione gratuita a tuo nome: con quella puoi collegare soltanto i tuoi conti."
      onSubmit={async () => {
        if (!file) throw new Error('Scegli il file .pem.');
        if (file.size > 10_000)
          throw new Error('Il file è troppo grande per essere una chiave.');
        await api('PUT', '/bank/app', {
          appId: appId.trim(),
          privateKey: await file.text(),
        });
        await reload();
      }}
      onClose={onClose}
    >
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>
          Entra nel{' '}
          <a
            className="underline"
            href="https://enablebanking.com/cp/applications"
            target="_blank"
            rel="noreferrer"
          >
            pannello di Enable Banking
          </a>{' '}
          con la tua email e registra un’app di tipo Production.
        </li>
        <li>
          Come redirect scrivi{' '}
          <code className="text-xs break-all select-all">
            {`${window.location.origin}/api/bank/callback`}
          </code>
        </li>
        <li>
          Premi «Activate by linking accounts» e collega i tuoi conti e le tue
          carte.
        </li>
      </ol>
      <TextField
        label="Codice dell’app (Application ID)"
        value={appId}
        onChange={setAppId}
        maxLength={60}
        required
      />
      <Field>
        <FieldLabel htmlFor={fileId}>File .pem della chiave</FieldLabel>
        <Input
          id={fileId}
          type="file"
          accept=".pem"
          onChange={(event) => setFile(event.target.files?.[0])}
        />
        <FieldDescription>
          Cash lo conserva cifrato e non lo mostra più a nessuno.
        </FieldDescription>
      </Field>
    </FormDialog>
  );
}
