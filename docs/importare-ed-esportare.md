# Importare ed esportare

L'importazione serve per caricare i mesi passati o per le banche non collegate. Si avvia da **Panoramica** o da **Movimenti**; sul telefono, dal menu «…» in alto.

[← Torna al README](../README.md)

## File accettati

| Origine         | File                      | Cosa si importa                                                                      |
| --------------- | ------------------------- | ------------------------------------------------------------------------------------ |
| Fineco          | Excel dei movimenti       | Solo i movimenti contabilizzati                                                      |
| Intesa Sanpaolo | Excel «Lista Operazione»  | Solo i movimenti contabilizzati, un conto alla volta                                 |
| Revolut         | CSV in italiano           | Solo le operazioni completate in euro                                                |
| Cash            | CSV esportato da **Cash** | I movimenti, con categorie, persone, note, trasferimenti, eventi e parte eccezionale |

Dall'estratto Intesa Sanpaolo restano fuori le singole spese della carta di credito: sono già comprese nell'addebito mensile.

Un file può avere fino a 5.000 movimenti. Se sono di più, dividilo in periodi più brevi.

## Senza doppioni

Puoi importare di nuovo un periodo già presente: i movimenti che Cash conosce non si ripetono. Vale anche tra un estratto, i movimenti scritti a mano e gli [aggiornamenti automatici](aggiornamenti-automatici.md). Se il file sembra di un altro conto, Cash si ferma e dice quale.

In **Conti**, ogni conto mostra il periodo coperto dagli estratti e gli eventuali giorni mancanti.

> [!TIP]
> Il saldo di un conto comprende tutti i suoi movimenti. Se il conto è collegato alla banca, resta giusto da solo. Altrimenti, dopo aver importato un periodo passato, controllalo e, se serve, correggilo con il saldo di oggi.

## Dagli scontrini

In **Nuovo movimento** tocca **Fotografa lo scontrino**: puoi scattare o scegliere una foto. Cash compila importo, data, negozio e, se conosce già il negozio, la categoria. Controlla sempre prima di salvare: con una foto mossa o uno scontrino sbiadito alcuni campi restano vuoti. I buoni pasto si tolgono dal totale.

La stessa spesa può arrivare anche dalla banca:

- **Se c'è già,** Cash la mostra e chiede se è la stessa. Rispondendo sì, aggiunge nome e categoria a quel movimento.
- **Se arriva dopo,** si unisce a quella dello scontrino, quando l'importo è uguale e le date distano al massimo cinque giorni.
- **Se hai scelto il conto sbagliato** fra due conti collegati, Cash se ne accorge dopo una decina di giorni e tiene solo il movimento della banca. Lo fa solo se importo e negozio coincidono.

Le spese in contanti vanno su un conto di tipo **Contanti**. Segna i prelievi come trasferimenti verso quel conto, altrimenti contano due volte.

Cloudflare legge circa 90 scontrini al giorno senza costi. Con il piano gratuito, oltre quel numero si scrive a mano fino al giorno dopo.

## Dal 730

In **Rimborsi** tocca **Carica il 730** e scegli il PDF della dichiarazione, quello completo con il Quadro E e il prospetto 730-3. Cash trova le spese che recuperi a rate, chiede conferma e mostra quanto deve ancora tornare, anno per anno. Il PDF si legge sul dispositivo, senza inviarlo.

Se hai solo la carta, fotografa la pagina del Quadro E e quelle del prospetto 730-3, fino a quattro foto e una persona per volta. Le foto si leggono con l'AI, quindi controlla bene numeri e anni.

- **Cosa legge:** ristrutturazioni, sismabonus, facciate, barriere architettoniche, risparmio energetico, Superbonus, mobili, IVA sulla casa in classe A o B, colonnine, riscatto dei contributi e spese sanitarie a rate (righi E4, E5, E6, E41-E43, E56, E57, E59, E61 ed E62).
- **Come controlla:** confronta la somma delle rate con le detrazioni del 730-3 e segnala le differenze.
- **Cosa resta fuori:** i crediti d'imposta del Quadro G e gli altri oneri a rate. Puoi aggiungerli a mano.
- **Se il 730 è di due persone,** le controlli una dopo l'altra.

Per ogni persona vale l'ultimo 730 caricato, che contiene già le rate dei precedenti.

> [!NOTE]
> È una stima. Una rata riduce le tasse di quell'anno: se ne paghi meno della detrazione, la parte in più va persa. Il rimborso vero dipende anche da redditi, trattenute e altre spese.

## Le categorie

Mentre importi, Cash assegna le categorie con le **regole automatiche**: se ne valgono più di una, vince quella con il testo più lungo. I movimenti che nessuna regola riconosce restano senza categoria. Quando crei una regola nuova, vale anche per loro.

Per i movimenti che arrivano dalle banche collegate, Cash guarda anche le scelte già fatte per le stesse descrizioni.

## Rimborsi e storni

Ogni categoria principale è **di spesa** o **di entrate**, e le sottocategorie la seguono. Si sceglie in **Categorie**: all'inizio è di entrate solo «Entrate», più quelle che avevano avuto soltanto accrediti.

- In una categoria di spesa le uscite aumentano lo speso e gli accrediti lo riducono. Una spesa di 100 € con un reso di 40 € vale 60 € in Panoramica, Analisi e Budget, e le entrate non salgono. La riga del reso dice «Rimborso».
- In una categoria di entrate vale l'opposto: un addebito è uno «Storno» e riduce le entrate.
- Senza categoria decide il segno: positivo è un'entrata, negativo un'uscita.
- Il rimborso conta nel giorno in cui arriva. Se in un periodo i rimborsi superano le spese, la categoria mostra un numero negativo: niente viene nascosto.
- Entrate meno uscite è sempre la somma dei movimenti, quindi risparmio e saldi non dipendono da questa scelta.

Un rimborso lasciato in «Entrate › Rimborsi» resta un'entrata. Per fargli ridurre una spesa, mettilo nella categoria di quella spesa.

## Esportare

In **Movimenti**, **Esporta CSV** salva l'elenco che stai vedendo, filtri compresi.

**Il CSV non è una copia di sicurezza.** Contiene solo i movimenti, e solo quelli dell'elenco. Restano fuori:

- i conti, con saldo iniziale, tipo, intestatario e ordine: prima di reimportare vanno ricreati con gli stessi nomi;
- le categorie (se mancano, il movimento resta senza), le regole e i budget;
- le scadenze, e il legame fra una scadenza e i suoi pagamenti;
- le persone, le banche collegate e i periodi già importati;
- i valori dei titoli, le ricevute PayPal, le impostazioni e le notifiche;
- di ogni movimento: il codice e la data della banca, chi l'ha inserito e la scelta «non è un giroconto».

Per una copia completa usa le [copie di sicurezza](installazione.md#copie-di-sicurezza).

Il file usa il punto e virgola come separatore e la virgola per i decimali. Si può anche scrivere a mano: bastano le colonne `Data`, `Descrizione` e `Importo`, negativo per le uscite.

```csv
Data;Descrizione;Importo
15/01/2026;Supermercato;-42,50
27/01/2026;Rimborso;18,00
```

Per salvare tutto il database, vedi [Copie di sicurezza](installazione.md#copie-di-sicurezza).
