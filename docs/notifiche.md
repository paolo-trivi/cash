# Promemoria

Cash può avvisarti sul telefono o sul computer quando c'è qualcosa da sapere. Non servono account, chiavi o impostazioni su Cloudflare.

[← Torna al README](../README.md)

## Attivarli

Apri **Altro → Promemoria** e tocca **Attiva**: arriva subito una notifica di conferma. Ogni telefono o computer si attiva da solo e ha le sue scelte.

**iPhone e iPad.** Serve iOS 16.4 o successivo e Cash deve essere [nella schermata Home](installazione.md#sul-telefono), aperto da quell'icona. In una scheda di Safari le notifiche non arrivano.

## Cosa arriva

| Avviso          | Quando                                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scadenze        | Tre giorni prima, o quando scegli tu                                                                                                                            |
| Rincari         | Quando una spesa fissa aumenta di più del 3%                                                                                                                    |
| Budget          | All'80% del limite del mese, e quando si supera. Lo speso è al netto dei rimborsi                                                                               |
| Banche e prezzi | 14 e 3 giorni prima della fine dell'autorizzazione, e quando non vale più. Se una banca o il prezzo di un titolo non si aggiorna da 3 giorni, poi da 14 e da 60 |

- **Una volta sola:** ogni cosa si dice una volta, e più scadenze stanno nella stessa notifica. Se non c'è nulla di nuovo, non arriva niente.
- **Di chi sono:** scadenze e rincari riguardano i tuoi conti e quelli comuni. La banca riguarda solo chi la può rinnovare; i prezzi fermi, i tuoi titoli e quelli comuni; i budget, tutti.
- **Importi:** sono nascosti, perché una notifica si legge anche a telefono bloccato. Si possono mostrare.
- **Orario:** le 8:00 in Italia, o l'ora che scegli. Cash controlla ogni ora: è il terzo orario alla voce `triggers` in `wrangler.jsonc`.

## Quanto prima

In **Come li vuoi** scegli uno o più anticipi, dal giorno stesso a 30 giorni prima. Valgono per tutte le scadenze attive, su quel dispositivo.

In **Scadenza per scadenza** decidi le eccezioni: un anticipo diverso, o mai. Si possono scegliere anche modificando la scadenza, e valgono per tutti quelli che la vedono.

**Scadenze non attive.** Se togli la spunta **Attiva**, la scadenza non conta nelle previsioni e non risulta in ritardo. Di norma non viene ricordata; se scegli un promemoria, Cash ti avvisa lo stesso, una volta, per la data che hai lasciato. Serve per esempio per un dominio che non vuoi rinnovare.

## Se non arrivano

1. Tocca **Invia una prova**.
2. Controlla che le notifiche di Cash siano permesse nelle impostazioni del telefono, e che non sia attiva una modalità che le silenzia.
3. Se hai tolto Cash dalla schermata Home e poi l'hai rimesso, attivale di nuovo.

Con **Famiglia → Esci da Cash** le notifiche si spengono su quel dispositivo. Se l'accesso scade da solo, invece, continuano ad arrivare.

## Chi le può leggere

La consegna passa dal servizio del browser: Apple, Google, Mozilla o Microsoft. Cash cifra ogni avviso per il singolo dispositivo, quindi il servizio sa che è arrivato qualcosa, ma non può leggerlo. Chi viene tolto da Cash non riceve più nulla.
