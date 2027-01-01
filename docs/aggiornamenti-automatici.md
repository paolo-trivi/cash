# Aggiornamenti automatici

Ogni mattina Cash legge i nuovi movimenti delle banche collegate e il valore dei titoli. È tutto facoltativo: senza, l'app funziona con gli estratti conto e l'inserimento a mano.

[← Torna al README](../README.md)

Lo stato si vede in **Conti → Aggiornamenti automatici**, dove **Aggiorna ora** avvia subito una lettura. L'orario è in `wrangler.jsonc`, alla voce `triggers`: `15 5 * * *` vuol dire le 5:15 UTC, cioè le 6:15 in Italia d'inverno e le 7:15 d'estate.

## Banche

Il collegamento passa da [Enable Banking](https://enablebanking.com/docs/), un intermediario di open banking. Cash può solo **leggere** saldi e movimenti. Si possono collegare tutte le banche italiane che Enable Banking supporta. Gli estratti conto si importano invece solo da Fineco, Intesa Sanpaolo e Revolut.

1. Nel [pannello di Enable Banking](https://enablebanking.com/cp/applications) registra un'app **Production** con redirect `https://cash.example.com/api/bank/callback`, usando il tuo indirizzo.
2. Attivala con **Activate by linking accounts**. In questo modo si usa per i propri conti senza un contratto, e si leggono solo i conti collegati lì.
3. Salva le chiavi nel Worker:

   ```sh
   npx wrangler secret put EB_APP_ID
   npx wrangler secret put EB_PRIVATE_KEY < chiave.pem
   ```

4. In **Conti**, modifica il conto e scegli la banca. Poi, in **Collega un conto**, premi **Collega** e autorizza l'accesso sul sito della banca.
5. Se la banca restituisce più conti o carte, abbina ciascuno al conto giusto di Cash.

L'autorizzazione dura quanto permette la banca, al massimo 180 giorni. Cash avvisa due settimane prima della scadenza: basta premere **Rinnova**.

### Più persone in famiglia

Le [condizioni di Enable Banking](https://enablebanking.com/terms/) ammettono l'uso gratuito solo per i conti di chi ha registrato l'app. Perciò ognuno collega i propri conti, con una registrazione sua:

1. Chi gestisce Cash aggiunge una volta sola un segreto che protegge le chiavi di tutti:

   ```sh
   openssl rand -base64 48 | npx wrangler secret put EB_KEYS_SECRET
   ```

2. La persona entra in Cash con la propria email e crea il conto, intestato a sé, con la sua banca.
3. Registra la propria app su Enable Banking, come nei passi 1 e 2 qui sopra.
4. In **Conti → La tua chiave di Enable Banking** carica il codice dell'app e il file `.pem`. Poi preme **Collega**.

La chiave resta nel database, cifrata, e Cash non la mostra più a nessuno. Se `EB_KEYS_SECRET` cambia, ognuno deve caricarla di nuovo.

- **Stessa banca:** ogni persona ha il proprio accesso, che solo lei può rinnovare.
- **Più banche:** ogni persona può collegarne quante ne vuole con la stessa chiave.
- **Conto cointestato:** resta all'accesso che l'ha collegato per primo, così i movimenti non arrivano due volte.
- **Chi non entra in Cash:** può avere un conto a proprio nome, da aggiornare con gli estratti o a mano.
- **Bonifici tra conti della famiglia:** se i due lati si riconoscono con certezza diventano un trasferimento, che non conta tra entrate e uscite. Negli altri casi si usa **Trasferimento**.

### Cosa succede ai movimenti

- **Doppioni:** quelli già presenti si riconoscono da importo, data vicina e codice della disposizione.
- **Categorie:** seguono le regole e le scelte già fatte per la stessa descrizione.
- **In attesa:** i movimenti non ancora contabilizzati arrivano quando la banca li conferma.
- **Eliminati a mano:** un movimento cancellato può tornare se ha meno di due settimane. Meglio escluderlo dai totali.

### Carta di credito e mutuo

Nelle impostazioni di una carta o di un mutuo, **Addebito su** indica il conto da cui la banca preleva i soldi.

- **Carta:** l'addebito mensile diventa un trasferimento verso la carta, così le spese non si contano due volte. Con più carte sullo stesso conto, Cash le distingue dalle ultime due cifre degli addebiti precedenti. Se non è sicuro, esclude l'addebito dai totali.
- **Mutuo:** la quota capitale di ogni rata riduce il debito, mentre la rata intera resta tra le uscite. Con due mutui sullo stesso conto, il debito va aggiornato a mano.

Per ora entrambi i riconoscimenti si basano sulle descrizioni usate da Intesa Sanpaolo.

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

## Spese fisse

Dopo ogni arrivo di movimenti, Cash abbina gli addebiti alle scadenze e cerca nuovi pagamenti che si ripetono. Le proposte aspettano sempre una conferma in **Scadenze**, e una proposta scartata non torna.

Per abbinare una scadenza inserita a mano, scrivi in **Nome nei movimenti** come appare nell'estratto conto. Le scadenze non creano movimenti: quelli arrivano dalla banca. Senza un nome da cercare, il pagamento si conferma con un tocco.
