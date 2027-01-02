# Pubblicazione automatica

Ogni unione in `main` passa dai controlli e va online da sola. Se cambia il database, prima aspetta un'approvazione.

[← Torna al README](../README.md)

Ci sono due modi, da usare **uno alla volta**:

- **[Da Cloudflare](#da-cloudflare).** Si imposta in pochi minuti, senza copiare chiavi su GitHub. È quello attivo su questo repository.
- **[Da GitHub Actions](#da-github-actions).** Prova la versione nuova senza traffico e torna indietro da solo. Richiede più configurazione ed è spento finché non lo accendi.

## Da Cloudflare

A ogni modifica di `main` Cloudflare esegue questi comandi, in ordine. Se uno non riesce, resta online la versione di prima.

1. `npm run check`: segreti e dati personali, formato, tipi, compilazione e test.
2. L'elenco delle migrazioni del database pubblicato. Se ce n'è una da applicare, o se l'elenco non si legge, si ferma.
3. `npx wrangler deploy`.

Non prova l'app in un browser e non torna indietro da solo. Le pull request non vengono costruite.

**Se cambia il database**, applica le migrazioni e poi riavvia la costruzione fermata, con **Retry build**:

```bash
npx wrangler d1 time-travel info cash
npm run db:migrate:remote
```

Il primo comando dà il punto di ripristino: conservalo.

**Per tornare alla versione precedente**, nel Worker apri **Deployments** e scegli **Rollback**. Poi correggi `main`, altrimenti l'unione successiva ripubblica lo stesso errore.

**Per impostarlo**, nel Worker apri **Settings → Builds**, collega il repository, scegli il ramo `main` e disattiva le costruzioni degli altri rami. Comando di costruzione: `npm run check`. Comando di pubblicazione, su una riga sola:

```bash
npx wrangler d1 migrations list DB --remote > /tmp/migrazioni.txt && cat /tmp/migrazioni.txt && grep -q "No migrations to apply" /tmp/migrazioni.txt && npx wrangler deploy
```

## Da GitHub Actions

### Cosa succede

```mermaid
flowchart LR
  A[Unione in main] --> B[Controlli]
  B --> C{Cambia il database?}
  C -- no --> E[Prova senza traffico]
  C -- sì --> D[Approvazione]
  D --> M[Punto di ripristino e migrazioni]
  M --> E
  E -- funziona --> F[Online]
  E -- non funziona --> G[Resta la versione di prima]
```

1. **Controlli.** Formato, tipi, test, app aperta in un browser, migrazioni provate su dati inventati, ricerca di segreti e dati personali. Sono gli stessi di ogni pull request.
2. **Approvazione.** Solo con migrazioni nuove. GitHub avvisa il revisore e mostra l'SQL da eseguire.
3. **Prova.** La versione nuova è caricata su Cloudflare ma non riceve traffico. Deve leggere il database vero e rispondere tre volte di fila.
4. **Online.** Passa a tutto il traffico e viene ricontrollata, compreso il fatto che un estraneo non entri. Se qualcosa non va, torna da sola la versione di prima.

Le pull request, anche di sconosciuti, eseguono solo i controlli: non ricevono segreti e non possono pubblicare.

### Tornare indietro

**Il codice.** In **Actions → Torna alla versione precedente → Run workflow**. Lascia vuota la casella per la versione subito prima. Una versione porta con sé anche i segreti di quando è stata creata: se nel frattempo ne hai cambiato uno, dopo il ritorno reimpostalo.

**Il database.** Non torna mai indietro da solo, perché si perderebbe tutto ciò che è stato registrato dopo. Il riepilogo dell'esecuzione riporta il punto di ripristino e il comando da usare, se serve davvero. Vale per 7 giorni, o 30 con il piano Workers a pagamento.

### Prima configurazione

Serve un Worker [già pubblicato a mano](installazione.md) una volta. I valori segreti si scrivono solo nelle pagine di Cloudflare e GitHub.

1. **Variabili in chiaro.** Nelle impostazioni del Worker, ogni valore riservato deve essere di tipo **Secret**. La pubblicazione si rifiuta di partire se ne trova uno in chiaro.
2. **Token di Cloudflare.** In **Manage Account → Account API Tokens** creane uno con due permessi: **Workers Editor** limitato al solo Worker `cash`, e **D1 Edit**. Il secondo vale per tutti i database dell'account, perché D1 non permette di sceglierne uno.
3. **Token di servizio.** In **Zero Trust → Access controls → Service credentials → Service Tokens** creane uno. Poi, nell'applicazione di Cash, aggiungi una regola con azione **Service Auth** che include quel token. Con questo si può leggere solo `/api/health`, che non contiene dati. Dura quanto scegli: alla scadenza la pubblicazione si ferma prima di toccare qualsiasi cosa.
4. **Ambiente `production`.** In GitHub, **Settings → Environments**. Limita i rami a `main` e aggiungi i segreti `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `ACCESS_CLIENT_ID` e `ACCESS_CLIENT_SECRET`.
5. **Ambiente `database`.** Limita i rami a `main` e attiva **Required reviewers** con il tuo nome. Lascia disattivato **Prevent self-review** se lavori da solo.
6. **Protezione di `main`.** In **Settings → Rules → Rulesets**: pull request obbligatoria, controllo **Tutto a posto** obbligatorio, niente push forzati né eliminazione.
7. **Interruttore.** In **Settings → Secrets and variables → Actions → Variables** crea `DEPLOY_ENABLED` con valore `true`. Toglila per sospendere le pubblicazioni.

## Modificare il database

Fra la migrazione e la pubblicazione, e dopo un ritorno indietro, il codice di prima lavora con lo schema nuovo. Per questo i controlli di GitHub eseguono i test di prima sullo schema nuovo.

- **Aggiungere** una tabella o una colonna con un valore predefinito va bene.
- **Eliminare o rinominare** richiede due pubblicazioni: prima il codice smette di usare la colonna, poi una migrazione la toglie.
- Una migrazione che elimina o rinomina dati deve dirlo in cima al file: `-- irreversibile: motivo`.
