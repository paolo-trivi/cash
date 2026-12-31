# Aggiornamenti automatici

Ogni mattina Cash legge i nuovi movimenti delle banche collegate e il valore dei titoli. È tutto facoltativo: senza, l'app funziona con gli estratti conto e l'inserimento a mano.

[← Torna al README](../README.md)

Lo stato si vede in **Conti → Aggiornamenti automatici**, dove **Aggiorna ora** avvia subito una lettura. L'orario è in `wrangler.jsonc`, alla voce `triggers`: `15 5 * * *` vuol dire le 5:15 UTC, cioè le 6:15 in Italia d'inverno e le 7:15 d'estate.

## Banche

Il collegamento passa da [Enable Banking](https://enablebanking.com/docs/), un intermediario di open banking. Cash può solo **leggere** saldi e movimenti. Le banche previste sono Fineco, Intesa Sanpaolo e Revolut.

1. Nel [pannello di Enable Banking](https://enablebanking.com/cp/applications) registra un'app **Production** con redirect `https://cash.example.com/api/bank/callback`, usando il tuo indirizzo.
2. Attivala con **Activate by linking accounts**. In questo modo si usa per i propri conti senza un contratto, e si leggono solo i conti collegati lì.
3. Salva le chiavi nel Worker:

   ```sh
   npx wrangler secret put EB_APP_ID
   npx wrangler secret put EB_PRIVATE_KEY < chiave.pem
   ```

4. In **Conti**, modifica il conto e scegli la banca. Poi premi **Collega** e autorizza l'accesso sul sito della banca.
5. Se la banca restituisce più conti o carte, abbina ciascuno al conto giusto di Cash.

L'autorizzazione dura quanto permette la banca, al massimo 180 giorni. Cash avvisa due settimane prima della scadenza: basta premere **Rinnova**.

### Cosa succede ai movimenti

- **Doppioni:** quelli già presenti si riconoscono da importo, data vicina e codice della disposizione.
- **Categorie:** seguono le regole e le scelte già fatte per la stessa descrizione.
- **In attesa:** i movimenti non ancora contabilizzati arrivano quando la banca li conferma.
- **Eliminati a mano:** un movimento cancellato può tornare se ha meno di due settimane. Meglio escluderlo dai totali.

### Carta di credito e mutuo

Se c'è **un solo conto di tipo carta**, l'addebito mensile diventa un trasferimento verso quel conto. Così le spese della carta non si contano due volte.

Se c'è **un solo conto di tipo mutuo**, la quota capitale di ogni rata riduce il debito. La rata intera resta tra le uscite.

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
