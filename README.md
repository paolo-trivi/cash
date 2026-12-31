# Cash

Le spese della famiglia in un posto solo: conti, movimenti, trasferimenti, budget e scadenze. Gira su Cloudflare (un Worker, un database D1) ed è accessibile solo alle persone ammesse da Cloudflare Access.

- **Panoramica**: saldo, entrate e uscite del mese, categorie, budget, prossime scadenze.
- **Movimenti**: ricerca, filtri, modifiche multiple, trasferimenti fra conti, import ed export.
- **Analisi**: andamento dell'anno, per categoria, per persona, flusso delle uscite.
- **Budget** mensili.
- **Scadenze**: spese fisse per categoria, con costo al mese e all'anno. Cash le abbina da solo agli addebiti veri, segnala rincari e ritardi e propone quelle nuove che trova nei movimenti. Non crea movimenti: quelli arrivano dalla banca.
- **Conti** condivisi da tutta la famiglia, compresi investimenti e mutui, che contano nel patrimonio ma non nel saldo disponibile; **Categorie** personalizzabili e regole automatiche.

Di ogni movimento Cash ricorda chi l'ha inserito (dall'identità di Access) e chi l'ha pagato.

## Messa in produzione

Servono Node.js 22 o successivo e un account Cloudflare che gestisca il dominio usato in `wrangler.jsonc` (`routes`, ora `cash.trivisonno.dev`).

**1. Database**

```sh
npm ci
npx wrangler login
npx wrangler d1 create cash
```

Copia il `database_id` restituito in `wrangler.jsonc` (al posto di quello di produzione già presente), poi applica le migrazioni:

```sh
npm run db:migrate:remote
```

**2. Applicazione in Zero Trust**

1. Nella dashboard Cloudflare apri **Zero Trust → Access controls → Applications → Create new application → Self-hosted and private**.
2. Con **Add public hostname** indica il dominio dell'app, senza percorso: `cash.trivisonno.dev`.
3. In **Access policies** crea una policy con azione **Allow** e regola **Include → Emails**, elencando gli indirizzi dei familiari. Chi non è in elenco non entra.
4. Scegli come si accede (per esempio codice via email) e la durata della sessione, poi salva.
5. Dall'applicazione copia l'**Application Audience (AUD) Tag**. Il team domain, `<nome>.cloudflareaccess.com`, è nelle impostazioni di Zero Trust.

**3. Pubblicazione e segreti**

```sh
npm run deploy                                # build + wrangler deploy
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN # es. nome.cloudflareaccess.com
npx wrangler secret put CF_ACCESS_AUD         # l'AUD copiato sopra
```

Finché i due segreti mancano, Cash risponde `401` a tutti. Per gli aggiornamenti successivi bastano `npm run db:migrate:remote` (se ci sono migrazioni nuove) e `npm run deploy`.

**Aggiungere o togliere una persona**: modifica gli indirizzi nella policy di Access. La persona compare in Cash al primo accesso; i suoi movimenti restano anche se la togli.

## Sviluppo locale

```sh
npm ci
cp .dev.vars.example .dev.vars   # scrivi l'email con cui vuoi entrare
npm run dev                      # http://localhost:8787
```

`npm run dev` compila l'interfaccia, applica le migrazioni al database locale e avvia il Worker. Per ricompilare l'interfaccia a ogni modifica, tieni aperto anche `npm run dev:ui`.

```sh
npm run check   # formato, lint, tipi, build e test
```

## Come funziona l'accesso

Ogni richiesta, file statici compresi, passa da `worker/access.ts`: il token `Cf-Access-Jwt-Assertion` (o il cookie `CF_Authorization` se l'intestazione manca) viene verificato con le chiavi pubbliche del team, controllando firma, emittente, `aud` e scadenza. Se qualcosa non torna la risposta è `401`. L'email si legge solo dal token verificato.

`DEV_BYPASS_ACCESS_EMAIL` è letto soltanto da `worker/dev.ts`, l'ingresso usato da `npm run dev`, e solo per richieste a `localhost`. Il Worker pubblicato parte da `worker/index.ts` e non contiene quel codice: impostare la variabile in produzione non ha effetto. Un test lo controlla sul pacchetto generato.

## Importare ed esportare

| Origine         | File                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fineco          | Excel dei movimenti; si importano solo quelli contabilizzati                                                                                     |
| Intesa Sanpaolo | Excel «Lista Operazione», un conto alla volta; solo contabilizzati, senza le spese della carta di credito, già comprese nel suo addebito mensile |
| Revolut         | CSV in italiano; solo operazioni completate in euro                                                                                              |
| Cash            | CSV esportato dall'app                                                                                                                           |

Reimportare un periodo già presente non crea doppioni. I file si leggono nel browser: al Worker arrivano solo i movimenti.

Il CSV di Cash usa `;` e la virgola decimale. Si può anche scrivere a mano: servono solo le colonne `Data`, `Descrizione` e `Importo` (negativo per le uscite).

**Copia di sicurezza**: `npx wrangler d1 export cash --remote --output backup.sql`. Contiene dati personali, non va nel repository.

## Aggiornamenti automatici

Ogni mattina (cron in `wrangler.jsonc`) Cash legge i nuovi movimenti delle banche collegate e la quotazione dei titoli. Lo stato è in **Conti → Aggiornamenti automatici**.

**Banche.** Passano da [Enable Banking](https://enablebanking.com/docs/), in sola lettura e, per i propri conti, senza contratto:

1. Registra un'app **Production** nel [pannello](https://enablebanking.com/cp/applications) con redirect `https://<dominio>/api/bank/callback` e attivala con **Activate by linking accounts**: si leggono solo i conti collegati lì.
2. `npx wrangler secret put EB_APP_ID` e `npx wrangler secret put EB_PRIVATE_KEY` (tutto il file `.pem`).
3. In **Conti** scegli la banca del conto, poi **Collega**. Il consenso dura al massimo quanto permette la banca, di solito 180 giorni; Cash avvisa due settimane prima.

I movimenti già presenti si riconoscono da importo, data vicina e codice disposizione: né l'open banking né un estratto Excel importato dopo creano doppioni. Un movimento eliminato a mano può tornare se ha meno di due settimane: meglio escluderlo dai totali. La categoria segue le regole e le scelte già fatte per la stessa descrizione. L'addebito mensile della carta diventa un trasferimento verso il conto di tipo carta, e la quota capitale della rata riduce il mutuo, se di quel tipo c'è un solo conto.

**Ricevute PayPal.** Gli addebiti PayPal prendono esercente e categoria dalle ricevute inoltrate via email:

1. In Cloudflare **Email Routing** aggiungi un sottodominio e una regola da un indirizzo non indovinabile al Worker `cash`.
2. `npx wrangler secret put PAYPAL_INBOX` con quell'indirizzo.
3. In Gmail inoltra lì le email di `assistenza@paypal.it` con un filtro. La conferma chiesta da Gmail compare in **Conti**.

**Titoli.** Con codice ISIN e valore nominale, il saldo di un BTP segue il prezzo del MOT di Borsa Italiana.

## Struttura

| Cartella      | Contenuto                                               |
| ------------- | ------------------------------------------------------- |
| `migrations/` | schema D1 e categorie iniziali                          |
| `worker/`     | API (Hono), verifica di Access, ingresso di sviluppo    |
| `src/domain/` | calcoli, formati bancari e tipi, senza dipendenze da UI |
| `src/client/` | interfaccia React                                       |
| `tests/`      | test su dominio, API e accesso con D1 locale            |

Cash deriva da [Capobuf/Cash](https://github.com/Capobuf/Cash), app desktop per professionisti.
