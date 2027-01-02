<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/client/assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="src/client/assets/logo-light.svg">
    <img src="src/client/assets/logo-light.svg" alt="Logo Cash" width="88">
  </picture>
</p>

<h1 align="center">Cash</h1>

<p align="center">
  <strong>Dove vanno i soldi di casa?</strong><br>
  Conti, spese e scadenze della famiglia in un'app privata, pensata per il telefono.
</p>

<p align="center">
  <a href="docs/installazione.md">Installazione</a> ·
  <a href="docs/aggiornamenti-automatici.md">Aggiornamenti automatici</a> ·
  <a href="docs/sicurezza.md">Sicurezza</a> ·
  <a href="docs/sviluppo.md">Sviluppo</a>
</p>

![Panoramica di Cash sul computer: saldo, entrate, uscite, risparmio del mese, prossime scadenze e spese per categoria](docs/images/panoramica.webp)

> Persone, conti e importi delle schermate sono inventati.

## Perché esiste

In una famiglia i soldi passano da molte parti: il conto comune, quelli personali, la carta, i contanti, il mutuo. Ogni banca mostra solo il suo pezzo, e nessuna risponde alle domande di tutti i giorni: **quanto abbiamo speso questo mese, per cosa, e quanto deve ancora uscire?**

Cash mette tutto insieme. Raccoglie i movimenti, li ordina per categoria e tiene d'occhio le spese fisse, così a fine mese è più facile capire dove si può risparmiare. Una volta collegata la banca, i movimenti arrivano da soli.

È un'app **per una sola famiglia**: ognuno installa la propria sul suo account Cloudflare, con il suo database, e decide chi può entrare. Non c'è un servizio a cui iscriversi.

## Cosa fa

- **Panoramica:** saldo di oggi, entrate, uscite e risparmio del mese, prossime scadenze, budget da tenere d'occhio, categorie più grandi e ultimi movimenti. Una riga raccoglie le cose da controllare: banche da rinnovare, trasferimenti da confermare, domande di Cash. Si sceglie di chi sono i conti (tutta la famiglia o una persona) e il periodo: un mese, un anno o due date.
- **Movimenti:** ricerca, filtri, modifiche a più movimenti insieme e trasferimenti fra conti, che non contano come spese. Di ognuno si sa chi l'ha inserito e chi ha pagato.
- **Scontrini:** fotografi lo scontrino e Cash compila importo, data e negozio; tu controlli e salvi. Se la stessa spesa arriva anche dalla banca, conta una volta sola.
- **Scadenze:** mutuo, bollette, abbonamenti e assicurazioni, con il costo al mese e all'anno. Cash riconosce gli addebiti e segnala ritardi e rincari.
- **Rimborsi:** carichi il 730 e Cash calcola quanto deve ancora tornare dalle spese a rate, come ristrutturazioni e mobili, anno per anno. Il PDF si legge sul dispositivo.
- **Analisi:** gli ultimi dodici mesi, o il periodo che scegli: entrate e uscite, spese per categoria e per persona, flusso delle uscite. Anche qui per tutta la famiglia o per una persona.
- **Patrimonio:** quanto valgono insieme conti, investimenti e debiti, giorno per giorno. Di ogni investimento mostra andamento, guadagno o perdita e cedole.
- **Spese eccezionali:** un acquisto grande o una festa restano nel saldo, ma fuori da medie, confronti e budget. Cash chiede da solo se una spesa insolita tornerà, e un evento unisce le spese della stessa occasione.
- **Budget:** un limite mensile per categoria, con quanto resta da spendere, al netto dei rimborsi.
- **Conti:** correnti, carte, contanti, risparmi, investimenti e mutui, nell'ordine che preferisci e intestati a chi vuoi, anche a chi non usa Cash. Gli ultimi due contano nel patrimonio, non nel saldo di oggi.
- **Categorie e regole:** categorie e sottocategorie da adattare alla famiglia, ognuna di spesa o di entrate. Un rimborso messo nella categoria della spesa la riduce, invece di contare come entrata. Le regole assegnano le categorie in base alla descrizione.
- **Importazione:** estratti di Fineco, Intesa Sanpaolo e Revolut, senza doppioni, ed esportazione in CSV.
- **Aggiornamenti automatici:** una procedura guidata collega la banca; poi i movimenti arrivano quattro volte al giorno e il valore dei BTP ogni mattina; gli addebiti PayPal prendono il nome del negozio dalle ricevute.
- **Promemoria:** scadenze, rincari, budget quasi finiti e banche da rinnovare, sul telefono. Scegli tu cosa, quanto prima e a che ora.

### Sul telefono

![Quattro schermate sul telefono: Panoramica, Movimenti, Scadenze e Conti](docs/images/telefono.webp)

Cash si aggiunge alla schermata Home e si apre come le altre app. Le sezioni più usate stanno nella barra in basso, con il pulsante **+** per segnare subito una spesa. L'icona a forma di occhio nasconde gli importi quando c'è qualcuno vicino. Segue il tema chiaro o scuro del dispositivo.

### Le spese fisse, senza segnarle a mano

![Scadenze: costo medio al mese e all'anno, rincari, una nuova spesa trovata nei movimenti e l'elenco per categoria](docs/images/scadenze.webp)

Cash cerca nei movimenti i pagamenti che si ripetono e li propone: basta confermare o scartare. Da quel momento abbina ogni addebito alla sua scadenza, calcola la data successiva e avvisa se l'importo aumenta o il pagamento non arriva.

### Dodici mesi a colpo d'occhio

![Analisi dell'anno: entrate e uscite per mese, andamento di una categoria e flusso delle uscite](docs/images/analisi.webp)

L'analisi confronta i mesi e mostra quali categorie pesano di più. Da qui si capisce se una spesa è stata un caso o un'abitudine.

## Come si utilizza

1. **Crea i conti** con il saldo di oggi: quello comune, quelli personali, la carta, i contanti.
2. **Importa un estratto conto** oppure [collega la banca](docs/aggiornamenti-automatici.md#banche).
3. **Sistema le categorie** e crea una regola per le descrizioni che tornano spesso.
4. **Conferma le spese fisse** che Cash trova nei movimenti.
5. **Imposta i budget** sulle categorie da tenere sotto controllo.

La guida [Importare ed esportare](docs/importare-ed-esportare.md) spiega quali file accetta ogni banca.

## Installazione

Servono **un account Cloudflare con un dominio, Git, Node.js 22 o successivo e npm**. La [guida all'installazione](docs/installazione.md) accompagna passo per passo: database, persone ammesse, pubblicazione e icona sul telefono.

Per provare Cash sul computer, senza account Cloudflare:

```sh
git clone https://github.com/paolo-trivi/cash.git
cd cash
npm ci
cp .dev.vars.example .dev.vars
npm run dev
```

L'app si apre su `http://localhost:8787` con un database locale vuoto.

## Le guide

| Guida                                                        | Contenuto                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------------- |
| [Installazione](docs/installazione.md)                       | Pubblicazione, persone ammesse, telefono, aggiornamenti e copie |
| [Importare ed esportare](docs/importare-ed-esportare.md)     | File accettati, doppioni, formato CSV                           |
| [Aggiornamenti automatici](docs/aggiornamenti-automatici.md) | Banche, ricevute PayPal, BTP, mutuo e carta di credito          |
| [Promemoria](docs/notifiche.md)                              | Come attivarli, cosa arriva e quando                            |
| [Sicurezza](docs/sicurezza.md)                               | Chi può entrare, dove stanno i dati, cosa resta fuori dal repo  |
| [Informativa](docs/informativa.md)                           | Dati e condizioni per chi collega una banca                     |
| [Pubblicazione](docs/pubblicazione.md)                       | Controlli, messa online automatica e ritorno indietro           |
| [Sviluppo](docs/sviluppo.md)                                 | Ambiente locale, struttura del codice e controlli               |

## Note sul progetto

- **Origine:** deriva da [Capobuf/Cash](https://github.com/Capobuf/Cash), app desktop per Windows dedicata ai preventivi e ai conti dei liberi professionisti. Da lì vengono il nome, il logo e lo stile grafico; questa versione ha un altro scopo e segue la sua strada.
- **Tutti vedono tutto:** le persone ammesse vedono e modificano gli stessi conti. Non ci sono conti nascosti agli altri.
- **Solo euro:** i movimenti in altre valute non vengono importati.
- **Fa fede la banca:** saldi, scadenze e valori dei titoli aiutano a orientarsi, ma non sostituiscono i documenti ufficiali.
