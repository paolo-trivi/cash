# Sicurezza e dati

Cash contiene i conti di una famiglia. Questa pagina spiega chi può leggerli e dove si trovano.

[← Torna al README](../README.md)

## Chi può entrare

I controlli sono tre, uno dietro l'altro:

1. **Cloudflare Access** chiede di identificarsi e lascia passare solo gli indirizzi in elenco.
2. **Il Worker** controlla di nuovo ogni richiesta, file statici compresi: verifica firma, emittente, destinatario e scadenza del token di Access. Se qualcosa non torna, o se manca la configurazione, risponde `401`.
3. **Cash fa entrare solo chi è atteso:** la prima persona, chi è stato aggiunto in **Famiglia** con quell'email e gli indirizzi in `ACCESS_ADMINS`. Gli altri ricevono `403` e non leggono nessun dato, anche se Access li ha lasciati passare. Serve quando la regola di Access è più larga della famiglia, per esempio un intero dominio.

L'unica eccezione è `/api/health`: accetta anche un token di servizio di Access, serve alla [pubblicazione automatica](pubblicazione.md) e risponde solo con il numero della versione.

L'email della persona si legge soltanto dal token verificato. Chi entra vede e modifica **tutti** i conti: Cash non distingue ruoli o permessi, con una sola eccezione: chi può entrare lo decidono solo gli indirizzi nel segreto `ACCESS_ADMINS`, se hai attivato gli [accessi decisi da Cash](installazione.md#decidere-gli-accessi-da-cash).

In quel caso il Worker conserva un token di Cloudflare che può modificare **una sola policy**, quella dei familiari. Quando togli una persona, Cash la rifiuta subito, anche se la sua sessione di Access è ancora valida.

L'accesso semplificato per lo sviluppo sta in un file separato, `worker/dev.ts`, e vale solo su `localhost`. Il Worker pubblicato non contiene quel codice, e un test lo controlla a ogni modifica.

## Dove stanno i dati

| Dato                                               | Dove si trova                                                 |
| -------------------------------------------------- | ------------------------------------------------------------- |
| Conti, movimenti, budget, scadenze                 | Database D1, nel tuo account Cloudflare                       |
| Nomi, email e date di nascita, se indicate         | Database D1, nel tuo account Cloudflare                       |
| Estratti conto                                     | Si leggono nel browser: al Worker arrivano solo i movimenti   |
| Foto degli scontrini                               | Le legge Workers AI di Cloudflare; Cash non le conserva       |
| Chiavi e indirizzi riservati                       | Segreti del Worker                                            |
| Chiavi di Enable Banking                           | Database D1, cifrate con il segreto `EB_KEYS_SECRET`          |
| Credenziali della banca                            | Si scrivono solo sul sito della banca, Cash non le vede       |
| Movimenti delle banche collegate                   | Passano da Enable Banking, con autorizzazione in sola lettura |
| Indirizzi dei dispositivi e chiavi delle notifiche | Database D1, non cifrati                                      |

Le [notifiche](notifiche.md) passano dal servizio del browser, che non può leggerle. Con una copia del database si potrebbero però inviare avvisi falsi ai dispositivi attivi.

Nella procedura guidata, il testo copiato dal pannello di Enable Banking contiene un codice che per circa un'ora dà accesso a quel profilo. Cash lo invia soltanto a Enable Banking, una volta, e non lo salva né lo scrive nei log.

La foto di uno scontrino parte solo quando la scegli tu, rimpicciolita e senza il luogo dello scatto. La legge un modello di [Workers AI](https://developers.cloudflare.com/workers-ai/platform/data-usage/), che secondo Cloudflare non la conserva e non la usa per addestrare modelli. Cash non la scrive nel database né nei log. La lettura può avvenire anche fuori dall'Unione europea.

Senza banche collegate, nessun movimento passa da intermediari. L'app non contiene pubblicità né strumenti di tracciamento.

## Cosa non va nel repository

Il codice è pubblico, i dati no. Restano fuori:

- estratti conto, esportazioni e copie del database;
- file `.dev.vars` e `.env`;
- email dei familiari, codici di Access, chiavi di Enable Banking e indirizzo delle ricevute;
- schermate con dati veri.

`.gitignore` blocca i casi più comuni, ma non sostituisce un controllo prima di ogni commit. L'indirizzo dell'app e il `database_id` in `wrangler.jsonc` si possono leggere, ma da soli non danno accesso ai dati.

## Se qualcosa va storto

- **Telefono perso:** revoca le sessioni della persona in Zero Trust, oppure premi **Togli accesso** in **Famiglia**.
- **Token degli accessi esposto:** eliminalo in **Account API Tokens**, controlla gli indirizzi nella policy `Cash: famiglia` e creane uno nuovo.
- **Chiave di Enable Banking esposta:** in **Conti → La tua chiave di Enable Banking** premi **Cambia**, rinnova le banche ed elimina la vecchia app dal pannello.
- **Indirizzo delle ricevute esposto:** cambia la regola di Email Routing, il segreto `PAYPAL_INBOX` e il filtro di Gmail.
- **Problema nel codice:** non pubblicare dati personali o dettagli sfruttabili. Contatta prima, in privato, chi mantiene il repository.
