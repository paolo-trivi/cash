# Installazione

Cash gira su Cloudflare: un Worker serve l'app, un database D1 conserva i dati e Cloudflare Access decide chi può entrare.

[← Torna al README](../README.md)

## Cosa serve

- Un account Cloudflare che gestisce un dominio.
- Git, Node.js 22 o successivo e npm.

Negli esempi l'indirizzo dell'app è `cash.example.com`: sostituiscilo con il tuo.

## 1. Scarica il progetto e crea il database

```sh
git clone https://github.com/paolo-trivi/cash.git
cd cash
npm ci
npx wrangler login
npx wrangler d1 create cash
```

L'ultimo comando restituisce un `database_id`.

## 2. Adatta la configurazione

In `wrangler.jsonc` sostituisci due valori, che nel repository sono quelli dell'installazione originale:

| Campo                         | Valore da scrivere                            |
| ----------------------------- | --------------------------------------------- |
| `routes[0].pattern`           | l'indirizzo dell'app, come `cash.example.com` |
| `d1_databases[0].database_id` | l'identificativo appena ricevuto              |

Poi crea le tabelle e le categorie iniziali:

```sh
npm run db:migrate:remote
```

## 3. Scegli chi può entrare

1. Nella dashboard Cloudflare apri **Zero Trust → Access controls → Applications → Create new application → Self-hosted and private**.
2. Con **Add public hostname** indica l'indirizzo dell'app, senza percorso.
3. In **Access policies** crea una policy con azione **Allow** e regola **Include → Emails**, con gli indirizzi dei familiari. Chi non è in elenco non entra.
4. Scegli come si accede, per esempio con un codice via email, e quanto dura la sessione. Una durata lunga, come un mese, evita di ripetere spesso l'accesso sul telefono.
5. Salva e copia l'**Application Audience (AUD) Tag**. Ti serve anche il team domain, `<nome>.cloudflareaccess.com`, che trovi nelle impostazioni di Zero Trust.

## 4. Pubblica

```sh
npm run deploy
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN   # <nome>.cloudflareaccess.com
npx wrangler secret put CF_ACCESS_AUD           # il codice AUD
```

Se vuoi [collegare le banche](aggiornamenti-automatici.md#banche), aggiungi anche il segreto che cifra le chiavi di ciascuno:

```sh
openssl rand -base64 48 | npx wrangler secret put EB_KEYS_SECRET
```

Finché mancano i primi due segreti, Cash risponde `401` a tutti: è voluto.

Ora apri l'indirizzo dell'app, entra e crea il primo conto. Il primo che entra diventa la prima persona di Cash: fallo tu. Da quel momento entra solo chi è stato aggiunto in **Famiglia**. Per ricevere i movimenti da soli, continua con gli [aggiornamenti automatici](aggiornamenti-automatici.md).

## Sul telefono

**iPhone.** Apri l'indirizzo in Safari ed entra. Tocca **Condividi** (se non lo vedi, è nel menu della pagina), poi **Aggiungi alla schermata Home**. Lascia attivo **Apri come app web** e tocca **Aggiungi**.

**Android.** Apri l'indirizzo in Chrome ed entra. Dal menu con i tre puntini scegli **Aggiungi a schermata Home** o **Installa app**.

L'app va aperta con la connessione attiva. Quando torni su Cash dopo un po', i dati si rileggono da soli; se l'accesso è scaduto, l'app chiede di entrare di nuovo.

## Aggiungere o togliere una persona

**Solo per intestarle un conto o una carta.** In **Famiglia** tocca **Aggiungi persona**, scrivi il nome e scegli i conti. L'email è facoltativa e da sola non dà l'accesso.

**Per farla entrare in Cash.** Servono due cose: il suo indirizzo ammesso in Access, e la persona aggiunta in **Famiglia** con la stessa email. Con gli [accessi decisi da Cash](#decidere-gli-accessi-da-cash) bastano la seconda e una conferma; altrimenti aggiungi tu l'indirizzo alla policy di Access. Al primo accesso la persona ritrova la sua voce e i suoi conti.

Chi supera Access ma non è in **Famiglia** viene respinto, con una frase che mostra l'indirizzo con cui è entrato: così una regola di Access troppo larga, per esempio un intero dominio, non apre i conti a chi non aspettavi. Attenzione agli indirizzi quasi uguali: per Cash `nome.cognome@` e `nomecognome@` sono due persone diverse.

Se qualcuno era entrato prima di questa regola e ha due voci, scrivi la sua email in quella senza accesso: Cash propone di unirle. Se togli qualcuno, i suoi movimenti restano.

### Decidere gli accessi da Cash

È facoltativo. Cash usa una policy tutta sua, separata da quella con cui entri tu: il token può cambiare soltanto quella, quindi un errore non può chiuderti fuori né toccare le altre applicazioni.

1. In **Zero Trust → Access controls → Policies** crea la policy `Cash: famiglia`, con azione **Allow** e regola **Include → Emails** con il solo indirizzo `nessuno@cash.example`. Aggiungila all'applicazione di Cash, accanto alla tua, e copia il suo identificativo.
2. In **Manage Account → Account API Tokens** crea un token con ambito **Specified Access Policies**, scegli `Cash: famiglia` e dai il permesso **Individual Access Policy → Admin**. Non aggiungere altro.
3. Salva quattro segreti:

```sh
npx wrangler secret put ACCESS_ACCOUNT_ID   # identificativo dell'account Cloudflare
npx wrangler secret put ACCESS_POLICY_ID    # identificativo della policy
npx wrangler secret put ACCESS_API_TOKEN    # il token appena creato
npx wrangler secret put ACCESS_ADMINS       # la tua email; più indirizzi separati da virgole
```

Solo gli indirizzi in `ACCESS_ADMINS` possono far entrare qualcuno o toglierlo, e sono gli unici che entrano senza essere stati aggiunti in **Famiglia**. Lascia i tuoi nella policy originale: Cash non li modifica.

## Il tuo profilo

In **Famiglia** tocca la matita accanto al tuo nome:

- **Apri Cash su** sceglie la vista iniziale: i tuoi conti, tutta la famiglia o un'altra persona. Vale solo per te, su ogni dispositivo. Panoramica, Movimenti, Scadenze, Analisi e Patrimonio partono da lì; puoi cambiare vista quando vuoi, vale in tutte le sezioni, e il giorno dopo ritrovi la tua. Compare quando i conti hanno almeno due intestatari.
- **Data di nascita** è facoltativa e serve a mostrare l'età. Si può indicare anche per i figli e per chi non entra in Cash. La vede chiunque entri in Cash.

## Aggiungere i figli

In **Famiglia** tocca **Aggiungi persona** e scegli **Figlio**. Poi **Aggiungi soldi** crea un suo conto: contanti, risparmi, un conto in banca o un investimento. Il saldo di oggi basta, anche se i risparmi sono nati prima di usare Cash.

- **I totali della famiglia non li comprendono.** Panoramica e Patrimonio li mostrano in «Soldi dei figli». Toccando un nome si vede solo la sua situazione.
- **Dargli dei soldi** è un trasferimento verso un suo conto: non è una spesa, e compare in «Messi da parte per i figli».
- **Usare i suoi soldi** è un trasferimento da un suo conto. Cash chiede se sono **per lui**, **in prestito** o **ripresi** senza restituirli. Lo stesso vale per una spesa pagata dal suo conto, che resta fra le sue uscite e non compare in quelle della famiglia.
- **Un prestito** resta in vista come «Da restituire» finché non torna tutto. Per restituire, tocca il nome del figlio e poi **Restituisci**. Se cambi idea, apri il movimento e scegli **Ripresi**. Prestiti e restituzioni non sono entrate né uscite della famiglia, e il suo saldo non comprende quanto gli dovete.
- **Di chi sono davvero i soldi** si indica nel conto: intestato a lui, oppure vostri e messi da parte. I totali non cambiano. Se il conto è a suo nome, Cash ricorda che quei soldi vanno usati nel suo interesse.
- **Un regalo ricevuto** si registra come entrata su un suo conto.
- **Li gestisce chi usa Cash**, che riceve anche i promemoria delle loro scadenze. Per ora i loro conti non si collegano alla banca: si aggiornano a mano o importando un file.

## Installare una versione nuova

```sh
git pull
npm ci
npm run db:migrate:remote
npm run deploy
```

`db:migrate:remote` applica solo le migrazioni che mancano. Se `git pull` segnala un conflitto in `wrangler.jsonc`, conserva il tuo indirizzo e il tuo `database_id`.

## Copie di sicurezza

Fai la copia e controllala subito: una copia mai provata non è una copia.

```sh
npx wrangler d1 export cash --remote --output backup.sql
npm run backup:check -- backup.sql
```

Il secondo comando ricarica il file in un database in memoria, sul tuo computer: non usa la rete e non tocca Cloudflare. Dice quante righe ha ogni tabella e il saldo di ogni conto, nell'ordine della schermata **Conti** e senza nomi: confrontali con quelli che vedi in Cash. Se il file è stato tagliato, o se mancano dei pezzi, lo dice e termina con un errore.

Il file contiene tutti i dati della famiglia: conservalo in un posto sicuro, fuori dalla cartella del progetto. Git ignora ogni file `.sql` fuori da `migrations/`, e il controllo del repository lo rifiuta anche se aggiunto a forza.

**La copia non contiene i segreti del Worker**, e Cloudflare non li mostra più dopo averli salvati. Tieni da parte soprattutto `EB_KEYS_SECRET`: senza, dopo un ripristino ognuno deve ripetere la [registrazione della propria banca](aggiornamenti-automatici.md).

## Come ripristinare

1. **Fermati.** Chiedi a tutti di non inserire altro. Annota l'ora e i saldi che vedi, e fai comunque una copia dello stato attuale: serve se il ripristino peggiora le cose.
2. **Se l'errore è recente**, usa il ripristino di D1, che copre gli ultimi 7 giorni, o 30 con il piano Workers a pagamento:

   ```sh
   npx wrangler d1 time-travel restore cash --timestamp 2026-01-31T08:00:00Z
   ```

   Il ripristino **sostituisce tutto il database**: le modifiche fatte dopo quel momento si perdono. Il comando mostra un segnalibro dello stato precedente: conservalo, serve per annullare.

3. **Se serve una copia più vecchia**, ricaricala in un database nuovo, mai sopra quello in uso:

   ```sh
   npm run backup:check -- backup.sql --ripristino backup-ripristino.sql
   npx wrangler d1 create cash-ripristino
   npx wrangler d1 execute cash-ripristino --remote --file backup-ripristino.sql
   ```

   Il primo comando serve davvero: nelle prove sul computer il file di `wrangler d1 export` così com'è **non si ricarica** in un database vuoto, perché crea le tabelle in un ordine che le loro regole non ammettono. `--ripristino` scrive gli stessi dati nell'ordine giusto, li prova e non sovrascrive un file che esiste già.

   Il database nuovo deve essere vuoto: **non applicare le migrazioni prima**, sono già nel file. Poi scrivi il nuovo `database_id` e `database_name` in `wrangler.jsonc`, applica le migrazioni che mancano alla copia (il controllo le elenca) e pubblica:

   ```sh
   npx wrangler d1 migrations apply DB --remote
   npm run deploy
   ```

   Tieni il database vecchio finché non hai finito i controlli.

4. **Controlla:** i saldi in **Conti** devono essere quelli del resoconto. Guarda poi gli ultimi movimenti, un trasferimento, le scadenze e le banche collegate, e manda una notifica di prova.

Dopo un ripristino da file:

- un'autorizzazione bancaria rinnovata dopo la copia va rifatta;
- possono tornare dispositivi che avevi tolto dalle notifiche, e ripetersi avvisi già arrivati;
- `backup-ripristino.sql` contiene tutti i dati: cancellalo a lavoro finito.

Il ripristino su Cloudflare non è stato provato con i dati veri: la prima volta fallo su un database di prova, con calma, prima di averne bisogno.
