# Pubblicazione automatica

Ogni unione in `main` passa dai controlli e va online da sola. Se cambia il database, prima aspetta un'approvazione.

[← Torna al README](../README.md)

## Cosa succede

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

## Tornare indietro

**Il codice.** In **Actions → Torna alla versione precedente → Run workflow**. Lascia vuota la casella per la versione subito prima. Una versione porta con sé anche i segreti di quando è stata creata: se nel frattempo ne hai cambiato uno, dopo il ritorno reimpostalo.

**Il database.** Non torna mai indietro da solo, perché si perderebbe tutto ciò che è stato registrato dopo. Il riepilogo dell'esecuzione riporta il punto di ripristino e il comando da usare, se serve davvero. Vale per 7 giorni, o 30 con il piano Workers a pagamento.

## Modificare il database

Fra la migrazione e la pubblicazione, e dopo un ritorno indietro, il codice di prima lavora con lo schema nuovo. Per questo GitHub esegue i test di prima sullo schema nuovo.

- **Aggiungere** una tabella o una colonna con un valore predefinito va bene.
- **Eliminare o rinominare** richiede due pubblicazioni: prima il codice smette di usare la colonna, poi una migrazione la toglie.
- Una migrazione che elimina o rinomina dati deve dirlo in cima al file: `-- irreversibile: motivo`.

## Prima configurazione

Serve un Worker [già pubblicato a mano](installazione.md) una volta. I valori segreti si scrivono solo nelle pagine di Cloudflare e GitHub.

1. **Variabili in chiaro.** Nelle impostazioni del Worker, ogni valore riservato deve essere di tipo **Secret**. La pubblicazione si rifiuta di partire se ne trova uno in chiaro.
2. **Token di Cloudflare.** In **Manage Account → Account API Tokens** creane uno con due permessi: **Workers Editor** limitato al solo Worker `cash`, e **D1 Edit**. Il secondo vale per tutti i database dell'account, perché D1 non permette di sceglierne uno.
3. **Token di servizio.** In **Zero Trust → Access controls → Service credentials → Service Tokens** creane uno. Poi, nell'applicazione di Cash, aggiungi una regola con azione **Service Auth** che include quel token. Con questo si può leggere solo `/api/health`, che non contiene dati. Dura quanto scegli: alla scadenza la pubblicazione si ferma prima di toccare qualsiasi cosa.
4. **Ambiente `production`.** In GitHub, **Settings → Environments**. Limita i rami a `main` e aggiungi i segreti `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `ACCESS_CLIENT_ID` e `ACCESS_CLIENT_SECRET`.
5. **Ambiente `database`.** Limita i rami a `main` e attiva **Required reviewers** con il tuo nome. Lascia disattivato **Prevent self-review** se lavori da solo.
6. **Protezione di `main`.** In **Settings → Rules → Rulesets**: pull request obbligatoria, controllo **Tutto a posto** obbligatorio, niente push forzati né eliminazione.
7. **Interruttore.** In **Settings → Secrets and variables → Actions → Variables** crea `DEPLOY_ENABLED` con valore `true`. Toglila per sospendere le pubblicazioni.
