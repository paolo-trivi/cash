import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { bankAppDetails } from '@domain/bank-app';
import type { AccountInput, AccountUpdate } from '@domain/model';
import {
  ChoiceField,
  FormDialog,
  Segmented,
  TextField,
} from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { createKeys, randomSecret } from '@/lib/keys';
import { useStore } from '@/lib/store';

const PANEL = 'https://enablebanking.com/cp/applications';
const NEW_ACCOUNT = '';

/** Apre la pagina della banca; al ritorno si riparte da Conti. */
export async function authorizeBank(
  body: { accountId: string } | { connectionId: string },
) {
  const { url } = await api<{ url: string }>('POST', '/bank/connect', body);
  window.location.assign(url);
}

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      // L'area di tocco è più alta della scritta.
      className="relative inline-flex items-center gap-1 font-medium underline after:absolute after:-inset-x-1 after:-inset-y-3.5"
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      {children}
      <ExternalLink aria-hidden="true" className="size-3.5" />
    </a>
  );
}

/** Un valore da riportare altrove, con il pulsante per copiarlo. */
function CopyRow({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.add({ type: 'success', title: `Copiato: ${label}` });
    } catch {
      toast.add({
        type: 'error',
        title: 'Copia non riuscita',
        description: 'Seleziona il testo e copialo a mano.',
      });
    }
  };
  return (
    <div className="flex items-center gap-2 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        <code className="block max-h-10 overflow-hidden text-xs break-all select-all">
          {value}
        </code>
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Copia ${label}`}
        onClick={() => void copy()}
      >
        <Copy aria-hidden="true" />
      </Button>
    </div>
  );
}

const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="list-decimal space-y-2 pl-5 text-sm">{children}</ol>
);

interface StepProps {
  onClose: () => void;
}

/** Solo per chi gestisce Cash, una volta per tutta la famiglia. */
function SecretStep({ onClose }: StepProps) {
  const { reload } = useStore();
  const [secret] = useState(randomSecret);
  return (
    <FormDialog
      title="Prepara Cash"
      description="Lo fa una volta sola chi ha installato Cash. Se non sei tu, chiedi a quella persona di aprire questa pagina: poi potrai collegare la tua banca."
      submitLabel="Ho fatto, continua"
      onSubmit={async () => {
        const { automation } = await api<{
          automation: { canStoreKeys: boolean };
        }>('GET', '/bootstrap');
        if (!automation.canStoreKeys)
          throw new Error(
            'Cash non trova ancora il valore. Dopo aver toccato «Deploy» aspetta qualche secondo e riprova.',
          );
        await reload();
        return false;
      }}
      onClose={onClose}
    >
      <p className="text-sm">
        Serve a proteggere le chiavi con cui ognuno collegherà le sue banche.
      </p>
      <Steps>
        <li>
          Apri le{' '}
          <OutLink href="https://dash.cloudflare.com/?to=/:account/workers/services/view/cash/production/settings">
            impostazioni di Cash su Cloudflare
          </OutLink>
          , il sito su cui è installato.
        </li>
        <li>
          Nel riquadro «<strong>Variables and Secrets</strong>» tocca «
          <strong>Add</strong>» e come tipo scegli «<strong>Secret</strong>».
        </li>
        <li>
          Copia nei due campi il nome e il valore qui sotto, poi tocca «
          <strong>Deploy</strong>».
        </li>
      </Steps>
      <div className="divide-y">
        <CopyRow label="Nome" value="EB_KEYS_SECRET" />
        <CopyRow label="Valore" value={secret} />
      </div>
      <p className="text-xs text-muted-foreground">
        Il valore è casuale e Cash non ne tiene una copia. Se un giorno lo
        cambi, ognuno dovrà registrarsi di nuovo.
      </p>
    </FormDialog>
  );
}

type Mode = 'auto' | 'manual' | 'file';

function RegisterStep({
  title,
  onClose,
  onReady,
}: StepProps & { title: string; onReady: () => void }) {
  const { automation, me, reload } = useStore();
  const draft = automation.bankAppDraft;
  const commandId = useId();
  const fileId = useId();
  const [mode, setMode] = useState<Mode>('auto');
  const [command, setCommand] = useState('');
  const [email, setEmail] = useState(me.email ?? '');
  const [appId, setAppId] = useState('');
  const [file, setFile] = useState<File>();
  const [failed, setFailed] = useState('');

  useEffect(() => {
    if (draft) return;
    let current = true;
    void (async () => {
      try {
        const keys = await createKeys();
        if (!current) return;
        await api('PUT', '/bank/app/draft', keys);
        await reload();
      } catch (cause) {
        if (current) setFailed((cause as Error).message);
      }
    })();
    return () => {
      current = false;
    };
  }, [draft, reload]);

  const details = bankAppDetails(window.location.origin, email.trim());
  const submit = async (): Promise<false> => {
    if (mode === 'file') {
      if (!file)
        throw new Error(
          'Scegli il file della chiave: il nome finisce con «.pem».',
        );
      if (file.size > 10_000)
        throw new Error(
          'Questo file è troppo grande per essere una chiave: scegli quello che finisce con «.pem».',
        );
      // Enable Banking dà al file il nome del codice dell'app.
      await api('PUT', '/bank/app', {
        appId: appId.trim() || /^[\da-f-]{36}/i.exec(file.name)?.[0] || '',
        privateKey: await file.text(),
      });
      onReady();
    } else if (mode === 'manual') {
      const { active } = await api<{ active: boolean }>(
        'POST',
        '/bank/app/check',
        { appId },
      );
      if (active) onReady();
    } else {
      await api('POST', '/bank/app/register', { command, email: email.trim() });
    }
    await reload();
    return false;
  };
  return (
    <FormDialog
      title={title}
      description="Cash legge i conti tramite Enable Banking, un servizio gratuito per uso personale. Qui ti registri: vale solo per i conti intestati a te, e nessuno può spostare soldi."
      submitLabel={
        mode === 'file'
          ? 'Carica la chiave'
          : mode === 'manual'
            ? 'Continua'
            : 'Registra Cash'
      }
      disabled={!draft && mode !== 'file'}
      onSubmit={submit}
      onClose={onClose}
    >
      <Segmented
        label="Come vuoi procedere"
        hideLabel
        options={[
          { value: 'auto', label: 'Guidata' },
          { value: 'manual', label: 'A mano' },
          { value: 'file', label: 'Ho la chiave' },
        ]}
        value={mode}
        onChange={setMode}
      />
      {failed && mode !== 'file' ? (
        <p role="alert" className="text-sm text-destructive">
          Non riesco a creare la chiave: {failed}
        </p>
      ) : null}
      {mode === 'auto' ? (
        <>
          <Steps>
            <li>
              Apri il <OutLink href={PANEL}>sito di Enable Banking</OutLink>,
              scrivi la tua email e tocca il link che ti arriva per posta.
            </li>
            <li>
              Scorri fino in fondo alla pagina e tocca la scritta «
              <strong>command line interface</strong>». Il modulo non va
              compilato.
            </li>
            <li>
              Compare un riquadro con un testo lungo in inglese: copialo tutto.
              Non serve capirlo.
            </li>
          </Steps>
          <Field>
            <FieldLabel htmlFor={commandId}>
              Incolla qui il testo copiato
            </FieldLabel>
            <Textarea
              id={commandId}
              className="max-h-28 font-mono md:text-xs"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              placeholder="curl -X POST -H …"
              autoComplete="off"
              spellCheck={false}
              required
            />
            <FieldDescription>
              È come una password: per circa un’ora apre il tuo profilo su
              Enable Banking, quindi non darlo a nessuno. Cash lo usa una volta
              per registrarsi e non lo conserva.
            </FieldDescription>
          </Field>
          <TextField
            label="Email di contatto per Enable Banking"
            type="email"
            value={email}
            onChange={setEmail}
            required
          />
        </>
      ) : mode === 'manual' ? (
        <>
          <Steps>
            <li>
              Apri il <OutLink href={PANEL}>sito di Enable Banking</OutLink>,
              entra con la tua email e scegli «<strong>Production</strong>».
            </li>
            <li>
              Scegli «<strong>Generate outside the browser</strong>»: la chiave
              l’ha già creata Cash e resta qui.
            </li>
            <li>
              Copia ogni valore nel campo con lo stesso nome, poi tocca «
              <strong>Register</strong>». Il sito mostra un codice: riportalo in
              fondo a questa pagina.
            </li>
          </Steps>
          <div className="divide-y">
            <CopyRow label="Application name" value={details.name} />
            <CopyRow
              label="Allowed redirect URLs"
              value={details.redirectUrl}
            />
            <CopyRow
              label="Application description"
              value={details.description}
            />
            <CopyRow
              label="Email for data protection matters"
              value={details.email}
            />
            <CopyRow label="Privacy URL" value={details.privacyUrl} />
            <CopyRow label="Terms URL" value={details.termsUrl} />
            <CopyRow
              label="Public certificate"
              value={draft?.publicKey ?? 'In preparazione…'}
            />
          </div>
          <TextField
            label="Codice dell’app (sul sito: «Application ID»)"
            value={appId}
            onChange={setAppId}
            maxLength={60}
            required
          />
        </>
      ) : (
        <>
          <p className="text-sm">
            Solo se ti eri già registrato su Enable Banking, con un’app
            «Production» attiva. Carica il file con la chiave, scaricato durante
            la registrazione: il nome finisce con «.pem».
          </p>
          <Field>
            <FieldLabel htmlFor={fileId}>File della chiave (.pem)</FieldLabel>
            <Input
              id={fileId}
              type="file"
              accept=".pem"
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </Field>
          <TextField
            label="Codice dell’app"
            description="Lascialo vuoto se il file ha ancora il nome originale."
            value={appId}
            onChange={setAppId}
            maxLength={60}
          />
        </>
      )}
    </FormDialog>
  );
}

function ActivateStep({
  title,
  onClose,
  onReady,
}: StepProps & { title: string; onReady: () => void }) {
  const { reload } = useStore();
  const check = useCallback(async () => {
    const { active } = await api<{ active: boolean }>(
      'POST',
      '/bank/app/check',
      {},
    );
    if (active) {
      onReady();
      await reload();
    }
    return active;
  }, [onReady, reload]);
  // Tornando da Enable Banking il passo si completa da solo.
  useEffect(() => {
    const listener = () => {
      if (document.visibilityState === 'visible')
        void check().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  }, [check]);
  return (
    <FormDialog
      title={title}
      description="Cash è registrato. Ora scegli, sul sito di Enable Banking, quali conti può leggere."
      submitLabel="Ho fatto, controlla"
      onSubmit={async () => {
        if (!(await check()))
          throw new Error(
            'Cash non è ancora attivo: collega almeno un conto sul sito di Enable Banking.',
          );
        return false;
      }}
      onClose={onClose}
      footer={
        <Button
          type="button"
          variant="ghost"
          className="md:mr-auto"
          onClick={() =>
            void api('DELETE', '/bank/app/draft')
              .then(reload)
              .catch((cause: Error) =>
                toast.add({
                  type: 'error',
                  title: 'Operazione non riuscita',
                  description: cause.message,
                }),
              )
          }
        >
          Ricomincia
        </Button>
      }
    >
      <Steps>
        <li>
          Apri le <OutLink href={PANEL}>tue app su Enable Banking</OutLink>. Se
          Cash non c’è, ricarica la pagina.
        </li>
        <li>
          Nel riquadro di Cash tocca «
          <strong>Activate by linking accounts</strong>», cioè attiva collegando
          i conti.
        </li>
        <li>
          Scegli l’Italia, la tua banca e «<strong>Personal</strong>» (uso
          personale). Poi dai il permesso sul sito della banca.
        </li>
        <li>
          Ripeti per ogni altra banca. Controlla che ci siano tutti i conti e le
          carte che vuoi in Cash: gli altri non arriveranno.
        </li>
      </Steps>
      <p className="text-xs text-muted-foreground">
        Puoi chiudere e riprendere più tardi da Conti: Cash ricorda a che punto
        sei.
      </p>
    </FormDialog>
  );
}

function ConnectStep({ title, onClose }: StepProps & { title: string }) {
  const { accounts, automation, me, reload } = useStore();
  // Ognuno collega i conti suoi o di tutta la famiglia, se non arrivano già.
  const connectable = accounts.filter(
    (item) =>
      !item.archived &&
      (item.bank || ['bank', 'card', 'savings'].includes(item.kind)) &&
      (!item.ownerId || item.ownerId === me.id) &&
      !automation.bankAccounts.some((row) => row.accountId === item.id),
  );
  const [accountId, setAccountId] = useState(connectable[0]?.id ?? NEW_ACCOUNT);
  const [name, setName] = useState('');
  const [bank, setBank] = useState('');
  const [banks, setBanks] = useState<string[]>();
  const [failed, setFailed] = useState('');
  const chosen = connectable.find((item) => item.id === accountId);
  const askBank = !chosen?.bank;
  useEffect(() => {
    if (!askBank || banks) return;
    api<string[]>('GET', '/bank/list').then(setBanks, (cause: Error) =>
      setFailed(cause.message),
    );
  }, [askBank, banks]);
  return (
    <FormDialog
      title={title}
      description="Dai a Cash il permesso di leggere il conto, sul sito della tua banca. La password della banca la scrivi solo lì."
      submitLabel="Vai alla banca"
      onSubmit={async () => {
        if (askBank && !bank) throw new Error('Scegli la banca.');
        let id = chosen?.id;
        if (chosen && askBank) {
          const input: AccountUpdate = {
            name: chosen.name,
            kind: chosen.kind,
            bank,
            ownerId: chosen.ownerId,
            archived: chosen.archived,
            isin: chosen.isin,
            nominal: chosen.nominal,
            debitAccountId: chosen.debitAccountId,
          };
          await api('PUT', `/accounts/${chosen.id}`, input);
        } else if (!chosen) {
          const input: AccountInput = {
            name: name.trim(),
            kind: 'bank',
            bank,
            ownerId: me.id,
            openingBalance: 0,
            archived: false,
            isin: null,
            nominal: null,
            debitAccountId: null,
          };
          ({ id } = await api<{ id: string }>('POST', '/accounts', input));
        }
        // Se la banca non risponde, riprovando il conto è già pronto.
        await reload();
        setAccountId(id!);
        await authorizeBank({ accountId: id! });
        return false;
      }}
      onClose={onClose}
    >
      <ChoiceField
        label="Conto di Cash in cui mettere i movimenti"
        options={[
          ...connectable.map((item) => ({
            value: item.id,
            label: item.bank ? `${item.name} · ${item.bank}` : item.name,
          })),
          { value: NEW_ACCOUNT, label: 'Crea un conto nuovo' },
        ]}
        value={accountId}
        onChange={setAccountId}
      />
      {chosen ? null : (
        <TextField
          label="Nome del conto"
          description="Il saldo lo legge Cash dalla banca."
          value={name}
          onChange={setName}
          maxLength={80}
          placeholder="Conto personale"
          required
        />
      )}
      {askBank ? (
        <ChoiceField
          label="Banca"
          options={[
            {
              value: '',
              label: banks ? 'Scegli la banca' : failed || 'Leggo l’elenco…',
            },
            ...(banks ?? []).map((value) => ({ value, label: value })),
          ]}
          value={bank}
          onChange={setBank}
        />
      ) : null}
      <p className="text-xs text-muted-foreground">
        Al ritorno Cash legge i movimenti degli ultimi 90 giorni. Se dalla banca
        arrivano altri conti o carte, scegli in Conti dove metterli.
      </p>
    </FormDialog>
  );
}

/** Con una chiave nuova le banche già collegate vanno autorizzate di nuovo. */
function RenewStep({ onClose }: StepProps) {
  const { automation, me } = useStore();
  const mine = automation.connections.filter((item) => item.memberId === me.id);
  const [id, setId] = useState(mine[0]!.id);
  return (
    <FormDialog
      title="Chiave cambiata"
      description="Con la chiave nuova le banche già collegate vanno autorizzate di nuovo, una alla volta. I movimenti restano al loro posto."
      submitLabel="Vai alla banca"
      onSubmit={async () => {
        await authorizeBank({ connectionId: id });
        return false;
      }}
      onClose={onClose}
    >
      <ChoiceField
        label="Banca da rinnovare"
        options={mine.map((item) => ({ value: item.id, label: item.bank }))}
        value={id}
        onChange={setId}
      />
      <p className="text-xs text-muted-foreground">
        Le altre si rinnovano da Conti, con «Rinnova». Alla fine elimina la
        vecchia app dal sito di Enable Banking.
      </p>
    </FormDialog>
  );
}

/**
 * Dal nulla alla banca collegata. Il passo dipende da ciò che il Worker sa già,
 * così si può chiudere e riprendere, anche da un altro dispositivo.
 */
export function BankWizard({
  replaceKey = false,
  onClose,
}: StepProps & {
  /** Registra una chiave nuova anche se ce n'è già una. */
  replaceKey?: boolean;
}) {
  const { automation, me } = useStore();
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const draft = automation.bankAppDraft;
  const registering =
    !ready && (replaceKey || draft?.appId || !automation.bankApp);
  if (registering && !automation.canStoreKeys)
    return <SecretStep onClose={onClose} />;
  if (registering)
    return draft?.appId ? (
      <ActivateStep
        title="Passo 2 di 3: scegli i conti"
        onClose={onClose}
        onReady={onReady}
      />
    ) : (
      <RegisterStep
        title="Passo 1 di 3: registrati"
        onClose={onClose}
        onReady={onReady}
      />
    );
  const mine = automation.connections.some((item) => item.memberId === me.id);
  if (ready && mine) return <RenewStep onClose={onClose} />;
  return (
    <ConnectStep
      title={
        ready
          ? 'Passo 3 di 3: autorizza la banca'
          : mine
            ? 'Collega un’altra banca'
            : 'Collega la tua banca'
      }
      onClose={onClose}
    />
  );
}
