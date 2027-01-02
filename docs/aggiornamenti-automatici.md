# Aggiornamenti automatici

Cash legge i nuovi movimenti delle banche collegate quattro volte al giorno e il valore dei titoli ogni mattina. È tutto facoltativo: senza, l'app funziona con gli estratti conto e l'inserimento a mano.

[← Torna al README](../README.md)

Lo stato si vede in **Conti → Banche collegate**, dove **Aggiorna ora** avvia subito una lettura.

Molte banche limitano le letture automatiche, di solito a quattro al giorno. Quando premi **Aggiorna ora**, Cash dice alla banca che sei presente, quindi la lettura dei tuoi conti non rientra in quel limite. I conti collegati dagli altri non si leggono: userebbero le letture automatiche di chi non è presente.

Se una lettura automatica supera il limite, Cash non mostra un errore: i movimenti arrivano con quella dopo. L'avviso compare solo se l'ultima lettura riuscita ha più di 36 ore.

Le letture sono alle 6:15, 12:15, 17:15 e 21:15 d'inverno, e un'ora dopo d'estate. Gli orari sono in `wrangler.jsonc`, alla voce `triggers`, in ora UTC. Se cambi il secondo, cambia anche `BANKS_CRON` in `worker/automation.ts`; il terzo è delle notifiche. Non aggiungere altre letture: quattro è di solito il massimo che la banca ammette.

Alcune banche contano ogni richiesta, e movimenti e saldo sono due. Perciò al mattino Cash chiede solo i movimenti. Le altre volte chiede solo il saldo, e i movimenti se il saldo è cambiato. Delle carte legge sempre i movimenti.

## Banche

Il collegamento passa da [Enable Banking](https://enablebanking.com/docs/), un intermediario di open banking. Cash può solo **leggere** saldi e movimenti. Si possono collegare tutte le banche italiane che Enable Banking supporta. Gli estratti conto si importano invece solo da Fineco, Intesa Sanpaolo e Revolut.

Una sola volta, chi gestisce Cash aggiunge il segreto che cifra le chiavi di tutti:

```sh
openssl rand -base64 48 | npx wrangler secret put EB_KEYS_SECRET
```

Poi ognuno apre **Conti → Collega la tua banca** e segue la procedura guidata:

1. **Registrati.** Entra nel pannello di Enable Banking con la tua email, apri **command line interface** in fondo alla pagina delle app, copia il testo e incollalo in Cash. Cash crea le chiavi e registra l'app al posto tuo. In alternativa si può compilare il modulo **A mano**, con i valori già pronti da copiare, o caricare una chiave che hai già.
2. **Scegli i conti.** Nel pannello premi **Activate by linking accounts** e collega i tuoi conti e le tue carte. Quelli non collegati qui non arrivano in Cash.
3. **Autorizza la banca.** Scegli il conto di Cash, o creane uno nuovo, e dai il consenso sul sito della banca.

Si può chiudere e riprendere in qualsiasi momento. Se la banca restituisce altri conti o carte, abbina ciascuno al conto giusto di Cash. Alla prima lettura il conto prende il saldo della banca, anche se contiene già movimenti. Se più avanti i due saldi non coincidono, in **Conti** compare **Usa il saldo della banca**.

L'accesso al pannello e la scelta dei conti restano sul sito di Enable Banking: servono la tua email e il consenso della banca, che nessun'app può dare al posto tuo.

### Storico

Dopo l'autorizzazione Cash recupera da solo tutti i movimenti che la banca conserva. Quanto si va indietro dipende dalla banca: di solito almeno un anno. Molte danno lo storico completo solo nella prima ora, quindi tieni Cash aperto finché non avvisa di aver finito. Se lo chiudi, alla riapertura riprende da dove era arrivato.

- **Chi aveva collegato la banca prima** trova **Recupera storico** in **Conti → Banche collegate**. Serve una nuova autorizzazione, e la banca può chiedere una conferma in più.
- **Saldi:** non cambiano, perché i movimenti vecchi erano già compresi.
- **Doppioni:** i movimenti già presenti si riconoscono. Nel periodo di un estratto importato Cash non ne aggiunge altri, perché l'estratto è già completo.
- **Mutuo:** le vecchie rate non riducono di nuovo il debito, che resta quello di oggi.
- **Ancora più indietro:** importa gli estratti conto scaricati dal sito della banca.

### Data degli acquisti

La banca registra un acquisto con la carta di debito anche diversi giorni dopo. Se nel testo scrive la data e l'ora vere, come fa Intesa Sanpaolo, Cash usa quelle: la spesa finisce nel giorno e nel mese giusti. Il saldo di oggi non cambia.

### Durata

L'autorizzazione dura quanto permette la banca, al massimo 180 giorni. Cash avvisa due settimane prima della scadenza: basta premere **Rinnova**.

### Più persone in famiglia

Le [condizioni di Enable Banking](https://enablebanking.com/terms/) ammettono l'uso gratuito solo per i conti di chi ha registrato l'app. Perciò ognuno collega i propri conti, con una registrazione sua e dal proprio accesso a Cash.

La chiave resta nel database, cifrata, e Cash non la mostra più a nessuno. Se `EB_KEYS_SECRET` cambia, ognuno deve ripetere la registrazione.

Per sostituire una chiave, premi **Cambia** in **La tua chiave di Enable Banking**. Quella in uso funziona finché la nuova app non è attiva; poi si rinnovano le banche e si elimina la vecchia app dal pannello.

Chi ha installato Cash prima della procedura guidata può avere la chiave nei segreti `EB_APP_ID` ed `EB_PRIVATE_KEY`: continua a funzionare, per una sola persona.

- **Stessa banca:** ogni persona ha il proprio accesso, che solo lei può rinnovare.
- **Più banche:** ogni persona può collegarne quante ne vuole con la stessa chiave.
- **Conto cointestato:** resta all'accesso che l'ha collegato per primo, così i movimenti non arrivano due volte.
- **Chi non entra in Cash:** può avere un conto a proprio nome, da aggiornare con gli estratti o a mano.
- **Soldi tra conti della famiglia:** i due lati diventano un trasferimento, che non conta tra entrate e uscite. Cash li unisce da solo quando ha una prova: lo stesso codice dell'operazione, l'IBAN, il nome dell'intestatario o di una persona della famiglia, oppure la parola «giroconto». Vale anche se il secondo conto arriva dopo. Se una riga nomina un estraneo, non li unisce.
- **Giroconti da confermare:** due movimenti opposti negli stessi giorni, senza una prova, non vengono uniti. Cash li propone: in **Movimenti** sotto ognuno compare «Sembra un giroconto con…», con **Unisci** e **Non lo è**, e la **Panoramica** ricorda quanti ne restano. Finché nessuno decide, contano come un'entrata e un'uscita. Perché Cash riconosca i familiari, in **Famiglia** scrivi nome e cognome come li scrive la banca, non un soprannome.
- **Trasferimento scritto a mano:** se su uno dei due conti c'è già un movimento vero con lo stesso importo negli stessi giorni, Cash usa quello invece di scriverne un altro, e te lo mostra subito. Se era un'altra cosa, togli la spunta da **È lo stesso movimento**: torna com'era e il trasferimento resta.
- **Verso un conto non collegato:** la prima volta si indica a mano con **È un trasferimento verso un altro conto**. Dalla volta dopo, per la stessa persona, ci pensa Cash.

### Cosa succede ai movimenti

- **Doppioni:** quelli già presenti si riconoscono da importo, data vicina e codice della disposizione.
- **Categorie:** seguono le regole e le scelte già fatte per la stessa descrizione.
- **In sospeso:** i pagamenti non ancora registrati dalla banca compaiono a parte, in cima a **Movimenti**, e non contano nel saldo e nei totali. Quando la banca li registra passano tra i movimenti. Nella carta del conto si legge anche quanto resta spendibile. Se la banca non dà questi dati, non compare nulla.
- **Modifiche a mano:** importo e conto di un movimento arrivato dalla banca non si cambiano, e il movimento non si elimina. Se non deve contare, si esclude dai totali.
- **Movimenti non importati:** Cash importa solo i movimenti in euro che sa leggere. Se la banca ne manda altri, per esempio in un'altra valuta o senza dire se sono entrate o uscite, non li inventa: li conta, e in **Conti** sotto il conto collegato scrive quanti ne ha lasciati fuori nell'ultima lettura. In quel caso confronta il saldo con quello della banca e aggiungi a mano ciò che manca.
- **Se si ferma:** la **Panoramica** avvisa quando una banca non si aggiorna da 3 giorni, quando l'aggiornamento del mattino non parte da più di un giorno e mezzo, e quando una lettura è ferma da più di 89 giorni: oltre, la banca non ridà i movimenti e servono gli estratti conto. Chi ha attivato i promemoria riceve anche una notifica.
- **Controllo del saldo:** se il saldo di un conto non coincide con quello della banca, la **Panoramica** lo segnala.

### Carta di credito e mutuo

Nelle impostazioni di una carta o di un mutuo, **Addebito su** indica il conto da cui la banca preleva i soldi.

- **Carta:** l'addebito mensile diventa un trasferimento verso la carta, così le spese non si contano due volte, anche se la carta si aggiunge dopo. Se in Cash non ci sono le spese pagate da quell'addebito, resta un'uscita. Con più carte sullo stesso conto, Cash le distingue dalle ultime due cifre degli addebiti precedenti o dalla somma del mese. Se non è sicuro, esclude l'addebito dai totali.
- **Mutuo:** la quota capitale di ogni rata riduce il debito, mentre la rata intera resta tra le uscite. Con due mutui sullo stesso conto, il debito va aggiornato a mano.

Un movimento scritto a mano su un mutuo o su un investimento cambia solo il saldo: nasce escluso da entrate e uscite. Per contarlo lo stesso, riaprilo e togli la spunta **Escludi dai totali e dai budget**.

Se **Addebito su** è vuoto, vale il conto corrente dello stesso accesso alla banca. L'addebito della carta si riconosce da descrizioni come «addebito estratto conto carta di credito»; la rata del mutuo, per ora, solo da quelle di Intesa Sanpaolo.

## Ricevute PayPal

Sull'estratto conto un acquisto con PayPal non dice in quale negozio è stato fatto. Le ricevute via email sì: Cash le abbina agli addebiti e ne ricava nome e categoria.

1. In Cloudflare apri **Compute → Email Service → Email Routing**, scegli il dominio e in **Settings → Subdomains** aggiungi un sottodominio, come `ricevute.example.com`. Usarne uno separato evita di toccare la posta del dominio principale.
2. In **Routing Rules** crea una regola da un indirizzo difficile da indovinare al Worker `cash`, con azione **Send to a Worker**.
3. Salva lo stesso indirizzo nel Worker:

   ```sh
   npx wrangler secret put PAYPAL_INBOX
   ```

4. In Gmail aggiungi l'indirizzo tra quelli di inoltro. La conferma chiesta da Gmail compare in **Conti**.
5. Crea un filtro che inoltra lì le ricevute di `assistenza@paypal.it`.

Cash rifiuta le email inviate ad altri indirizzi e quelle con un mittente non autenticato. Legge solo le ricevute PayPal e la conferma di Gmail.

## BTP

In un conto di tipo **Investimenti**, scrivi il codice ISIN e il valore nominale del BTP. Il saldo segue il prezzo del MOT di Borsa Italiana; se la lettura non riesce, resta l'ultimo valore.

Per gli altri investimenti il valore si aggiorna a mano.

### Storico e guadagno

Ogni lettura resta salvata, una per giorno di mercato. Lo stesso vale ogni volta che scrivi a mano il valore di un altro investimento. In **Patrimonio** trovi il grafico, il guadagno o la perdita e il patrimonio di tutti i conti nel tempo.

- **Guadagno o perdita:** in **Acquisti** scrivi quanto hai pagato, anche in più volte. Il valore non comprende il rateo della cedola in corso né le tasse su un'eventuale vendita.
- **Cedole e dividendi:** Cash li riconosce tra i movimenti e li mostra a parte, senza contarli due volte. Con più investimenti scrivi il **Nome nei movimenti** di ognuno. Per un BTP a cedola fissa stima quelle incassate prima dei movimenti in Cash, al netto del 12,5% di tasse, e le segna come stimate.
- **Valori passati:** Cash non scarica i prezzi storici, perché Borsa Italiana ed Euronext non permettono di farlo in automatico. Puoi incollare tu date e prezzi: nel grafico restano tratteggiati, distinti da quelli letti.

## Spese fisse

Dopo ogni arrivo di movimenti, Cash abbina gli addebiti alle scadenze e cerca nuovi pagamenti che si ripetono. Le proposte aspettano sempre una conferma in **Scadenze**, e una proposta scartata non torna.

Per abbinare una scadenza inserita a mano, scrivi in **Nome nei movimenti** come appare nell'estratto conto. Le scadenze non creano movimenti: quelli arrivano dalla banca. Senza un nome da cercare, il pagamento si conferma con un tocco.
