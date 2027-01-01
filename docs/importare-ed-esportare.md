# Importare ed esportare

L'importazione serve per caricare i mesi passati o per le banche non collegate. Si avvia da **Panoramica** o da **Movimenti**.

[← Torna al README](../README.md)

## File accettati

| Origine         | File                      | Cosa si importa                                          |
| --------------- | ------------------------- | -------------------------------------------------------- |
| Fineco          | Excel dei movimenti       | Solo i movimenti contabilizzati                          |
| Intesa Sanpaolo | Excel «Lista Operazione»  | Solo i movimenti contabilizzati, un conto alla volta     |
| Revolut         | CSV in italiano           | Solo le operazioni completate in euro                    |
| Cash            | CSV esportato da **Cash** | Tutto, comprese categorie, persone, note e trasferimenti |

Dall'estratto Intesa Sanpaolo restano fuori le singole spese della carta di credito: sono già comprese nell'addebito mensile.

Un file può avere fino a 5.000 movimenti. Se sono di più, dividilo in periodi più brevi.

## Senza doppioni

Puoi importare di nuovo un periodo già presente: i movimenti che Cash conosce non si ripetono. Vale anche tra un estratto, i movimenti scritti a mano e gli [aggiornamenti automatici](aggiornamenti-automatici.md). Se il file sembra di un altro conto, Cash si ferma e dice quale.

In **Conti**, ogni conto mostra il periodo coperto dagli estratti e gli eventuali giorni mancanti.

> [!TIP]
> Il saldo di un conto comprende tutti i suoi movimenti. Se il conto è collegato alla banca, resta giusto da solo. Altrimenti, dopo aver importato un periodo passato, controllalo e, se serve, correggilo con il saldo di oggi.

## Le categorie

Mentre importi, Cash assegna le categorie con le **regole automatiche**: se ne valgono più di una, vince quella con il testo più lungo. I movimenti che nessuna regola riconosce restano senza categoria. Quando crei una regola nuova, vale anche per loro.

Per i movimenti che arrivano dalle banche collegate, Cash guarda anche le scelte già fatte per le stesse descrizioni.

## Esportare

In **Movimenti**, **Esporta CSV** salva l'elenco che stai vedendo, filtri compresi.

Il file usa il punto e virgola come separatore e la virgola per i decimali. Si può anche scrivere a mano: bastano le colonne `Data`, `Descrizione` e `Importo`, negativo per le uscite.

```csv
Data;Descrizione;Importo
15/01/2026;Supermercato;-42,50
27/01/2026;Rimborso;18,00
```

Per salvare tutto il database, vedi [Copie di sicurezza](installazione.md#copie-di-sicurezza).
