# Sviluppo

[← Torna al README](../README.md)

## Avvio

Serve Node.js 22 o successivo. Non serve un account Cloudflare.

```sh
npm ci
cp .dev.vars.example .dev.vars   # scrivi l'email con cui vuoi entrare
npm run dev                      # http://localhost:8787
```

`npm run dev` compila l'interfaccia, prepara il database locale e avvia il Worker. Per ricompilare l'interfaccia a ogni modifica, tieni aperto in un secondo terminale `npm run dev:ui`.

Il database locale sta in `.wrangler/`, separato da quello pubblicato. Per ripartire da zero, elimina quella cartella.

Sul computer la lettura degli scontrini non funziona: usa Workers AI, che esiste solo su Cloudflare. Per questo `npm run dev` avvia Wrangler con `--local`, che non chiede un account.

L'email in `.dev.vars` diventa la prima persona del database locale. Se poi la cambi, Cash ti respinge come farebbe online con uno sconosciuto: aggiungi prima la nuova email in **Famiglia**, oppure riparti da un database vuoto cancellando `.wrangler/state`.

## Comandi

| Comando                     | Cosa fa                                                                      |
| --------------------------- | ---------------------------------------------------------------------------- |
| `npm run dev`               | Avvia Cash sul computer                                                      |
| `npm run dev:ui`            | Ricompila l'interfaccia a ogni modifica                                      |
| `npm run check`             | Controlla formato, lint e tipi, poi compila ed esegue test                   |
| `npm test`                  | Esegue solo i test, dopo una compilazione                                    |
| `npm run smoke`             | Apre in Chrome l'app compilata, visita ogni sezione e prova i flussi critici |
| `npm run backup:check`      | Controlla che una copia del database si ricarichi                            |
| `npm run format`            | Sistema il formato dei file                                                  |
| `npm run db:migrate:local`  | Applica le migrazioni al database locale                                     |
| `npm run db:migrate:remote` | Applica le migrazioni al database pubblicato                                 |
| `npm run deploy`            | Compila e pubblica                                                           |

Prima di aprire una pull request verso `main` esegui `npm run check`. GitHub fa gli stessi controlli, apre l'app in un browser e prova le migrazioni; dopo l'unione, la versione nuova [va online da sola](pubblicazione.md).

## Come è fatto

```mermaid
flowchart LR
  P[Telefono o computer] --> A[Cloudflare Access]
  A --> W[Worker]
  W --> D[(Database D1)]
  W --> S[Interfaccia React]
  C[Ogni mattina] --> W
  W --> B[Enable Banking]
  W --> Q[Borsa Italiana]
  W --> I[Workers AI, per gli scontrini]
  E[Ricevute PayPal] --> W
```

| Cartella      | Contenuto                                                                  |
| ------------- | -------------------------------------------------------------------------- |
| `src/client/` | Interfaccia React: sezioni in `views/`, componenti in `components/`        |
| `src/domain/` | Calcoli, formati delle banche e tipi, senza dipendenze dall'interfaccia    |
| `worker/`     | API con Hono, verifica di Access, banche, ricevute e lavoro di ogni giorno |
| `migrations/` | Schema del database e categorie iniziali                                   |
| `tests/`      | Test su calcoli, API e accesso, con un database D1 locale                  |
| `scripts/`    | Controlli del repository, prova nel browser e pubblicazione                |
| `docs/`       | Guide e schermate                                                          |

## Regole da conoscere

- **Importi:** sono centesimi interi con segno. Gli accrediti sono positivi, gli addebiti negativi.
- **Entrata o uscita:** lo decide `flowOf` in `src/domain/summary.ts`, mai il solo segno. In una categoria di spesa un accredito è un rimborso e riduce le uscite; in una di entrate (`categories.income`) un addebito riduce le entrate. Chi somma fa sempre `entrate += importo` o `uscite -= importo`, così la differenza resta la somma dei movimenti.
- **Trasferimenti:** sono due movimenti con lo stesso `transfer_id` e non contano nei totali. Si uniscono solo con `linkPair` o `claimSide`, mai una riga per volta. Due movimenti con lo stesso `transfer_hint` sono una proposta: contano finché una persona non li unisce.
- **Salvataggi ripetuti:** chi crea un movimento, un trasferimento o una scadenza manda un `id` scelto dal browser all'apertura della finestra. Se la risposta si perde e la persona riprova, il server ritrova il primo salvataggio; con dati diversi risponde 409 invece di scrivere.
- **Eccezionali:** `exceptional` è la parte di un movimento che non si ripete, senza segno: `NULL` non ancora deciso, 0 normale. Conta nel saldo, ma `countedTransactions` la toglie dai totali e `usualAmount` dalle scadenze.
- **Persone:** nelle viste di una persona contano i movimenti dei conti intestati a lei, chiunque abbia pagato. I conti di tutta la famiglia stanno sotto «Conti in comune», così le viste sommate danno il totale. I trasferimenti con gli altri si mostrano a parte.
- **Figli:** i conti di una persona con `child` non sono della famiglia: `inScope` li lascia fuori da saldi, totali, budget e patrimonio. Si vedono scegliendo la persona.
- **Soldi dei figli usati:** `child_use` sta sul movimento del conto del figlio: `own` per lui, `loan` in prestito, `taken` ripreso, `repaid` restituito, `NULL` non ancora deciso. Il debito non si salva: lo calcola `childDebts` dai movimenti, così eliminarne uno lo corregge.
- **Vista:** `scope` nello store è una sola per tutta l'app. Movimenti ne fa il filtro di partenza dei conti, Scadenze la applica, Budget resta di tutta la famiglia e lo scrive. `src/client/lib/view.ts` la ricorda fino a sera in `sessionStorage`.
- **Vista iniziale:** `members.home` è uno `Scope`, letto solo per chi entra. Se non vale più, per esempio perché la persona non ha conti, si torna alla famiglia.
- **Migrazioni:** si aggiunge un file nuovo. Quelle già pubblicate non si modificano, e il codice di prima deve funzionare anche con lo schema nuovo ([perché](pubblicazione.md#modificare-il-database)).
- **Accesso:** nessuna rotta può precedere la verifica in `worker/app.ts`.
- **Dati di prova:** nei test e nelle schermate solo nomi e importi inventati.
