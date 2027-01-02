import { z } from 'zod';
import {
  FREQUENCIES,
  type Frequency,
  isIsoDate,
  localDate,
  shiftDays,
} from './dates';
import { MAX_CENTS } from './money';
import { NEVER, REMINDER_DAYS } from './reminders';

export const ACCOUNT_KINDS = [
  'bank',
  'card',
  'cash',
  'savings',
  'investment',
  'loan',
] as const;
export const BANKS = ['Fineco', 'Intesa Sanpaolo', 'Revolut'] as const;
export type Bank = (typeof BANKS)[number];
export const MAX_IMPORT_ROWS = 5000;

const id = z.string().min(1).max(64);
const date = z.string().refine(isIsoDate, 'Data non valida.');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mese non valido.');
const name = z.string().trim().min(1, 'Il nome è obbligatorio.').max(80);
const description = z
  .string()
  .trim()
  .min(1, 'La descrizione è obbligatoria.')
  .max(500);
const notes = z.string().trim().max(1000);
const cents = z.int().min(-MAX_CENTS).max(MAX_CENTS);
const signed = cents.refine((value) => value !== 0, 'Inserisci un importo.');
const positive = z.int().min(1, 'Inserisci un importo.').max(MAX_CENTS);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Facoltativa. Il server può essere ancora al giorno prima. */
const birthDate = date
  .refine(
    (value) => value >= '1900-01-01' && value <= shiftDays(localDate(), 1),
    'Controlla la data di nascita.',
  )
  .nullable()
  .optional();

const taxYear = z.int().min(2000).max(2100);
/** Una spesa detratta a rate nel 730, con la rata di quell'anno. */
export const taxRateInput = z
  .strictObject({
    description: z
      .string()
      .trim()
      .min(1, 'La descrizione è obbligatoria.')
      .max(120),
    /** L'anno della spesa. */
    year: taxYear.nullable(),
    spent: positive,
    percent: z.int().min(1).max(110),
    installment: z.int().min(1).max(20),
    installments: z.int().min(1).max(20),
  })
  .refine((value) => value.installment <= value.installments, {
    message: 'Il numero della rata supera quello delle rate.',
  });
/** Il 730 di una persona. `year` è l'anno del rimborso, non dei redditi. */
export const taxReturnInput = z.strictObject({
  memberId: id,
  year: taxYear,
  refund: z.int().min(0).max(MAX_CENTS).nullable(),
  rates: z.array(taxRateInput).max(60),
});
/** Le pagine di un 730 fotografate: una lettura per foto. */
export const taxScanInput = z.strictObject({
  images: z
    .array(
      z
        .string()
        .max(4_000_000, 'Foto troppo pesante.')
        .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/),
    )
    .min(1)
    .max(4, 'Al massimo quattro foto per volta.'),
});

/** Il proprio profilo. Ciò che manca non cambia. */
export const memberInput = z.strictObject({
  name,
  birthDate,
  /** I conti da vedere all'apertura, come in `Scope`. */
  home: z
    .string()
    .max(80)
    .regex(/^(di:.*)?$/)
    .optional(),
});
/** Chi non è ancora entrato: il nome e i conti intestati, che sono tutti e soli questi. */
export const holderInput = z
  .strictObject({
    name,
    /** L'email con cui entrerà: al primo accesso ritrova i suoi conti. */
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email('Email non valida.').max(200))
      .nullable()
      .default(null),
    /** Conferma di passare tutto a chi è già entrato con quell'email. */
    merge: z.boolean().default(false),
    /** Il suo denaro resta fuori dai totali della famiglia. Se manca, non cambia. */
    child: z.boolean().optional(),
    birthDate,
    accountIds: z.array(id).max(500),
  })
  .refine((value) => !(value.child && value.email), {
    message: 'Un figlio non entra in Cash: togli l’email o scegli Adulto.',
    path: ['email'],
  });

/** L'indirizzo mostrato nella conferma: se nel frattempo è cambiato, si rifiuta. */
export const accessInput = z.strictObject({ email: z.string().max(200) });

const accountFields = z.strictObject({
  name,
  kind: z.enum(ACCOUNT_KINDS),
  /** Una di `BANKS` o, per il solo collegamento, il nome su Enable Banking. */
  bank: z.string().trim().min(1).max(80).nullable(),
  ownerId: id.nullable(),
  archived: z.boolean(),
  /** Titolo quotato: il saldo segue il prezzo in percentuale del nominale. */
  isin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}[A-Z\d]{9}\d$/, 'Codice ISIN non valido.')
    .nullable()
    .default(null),
  nominal: positive.nullable().default(null),
  /** Carte e mutui: il conto da cui la banca preleva il saldo o la rata. */
  debitAccountId: id.nullable().default(null),
  /**
   * Conto di un figlio: intestato a lui, oppure soldi dei genitori messi da
   * parte; `null` se non è indicato. Se manca, non cambia.
   */
  inChildName: z.boolean().nullable().optional(),
});
/** Un conto nuovo parte dal suo saldo: non ha ancora movimenti. */
export const accountInput = accountFields.extend({ openingBalance: cents });
/**
 * Chi modifica un conto scrive il saldo di oggi, e solo se lo vuole cambiare:
 * quello di partenza lo ricava il server dai movimenti che ci sono in quel
 * momento. Calcolarlo nel browser userebbe dati che possono essere vecchi.
 */
export const accountUpdateInput = accountFields.extend({
  balance: cents.optional(),
});

/** I servizi di notifica dei browser: Cash non scrive a nessun altro indirizzo. */
const PUSH_HOST =
  /(^|\.)(push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com|fcm\.googleapis\.com|jmt17\.google\.com)$/;
const endpoint = z.url({ protocol: /^https$/, hostname: PUSH_HOST }).max(2000);
const pushPrefs = z.strictObject({
  due: z.boolean(),
  increase: z.boolean(),
  budget: z.boolean(),
  bank: z.boolean(),
  /** Mostra gli importi, che si leggono anche a telefono bloccato. */
  amounts: z.boolean(),
  /** Giorni di anticipo: vuoto, solo le scadenze con un promemoria loro. */
  dueDays: z
    .array(z.literal(REMINDER_DAYS))
    .max(REMINDER_DAYS.length)
    .default([3]),
  /** Ora italiana. */
  hour: z.int().min(0).max(23).default(8),
});
export type PushPrefs = z.infer<typeof pushPrefs>;
export const pushEndpointInput = z.strictObject({ endpoint });
export const pushStateInput = z.strictObject({ endpoint: endpoint.nullable() });
export const pushDeviceInput = z.strictObject({
  endpoint,
  p256dh: z.string().regex(/^[\w-]{87}$/),
  auth: z.string().regex(/^[\w-]{22}$/),
  prefs: pushPrefs,
});
export type PushDeviceInput = z.infer<typeof pushDeviceInput>;
export interface PushState {
  /** La chiave con cui il browser riconosce Cash. */
  publicKey: string;
  /** Le scelte di questo dispositivo; null se non riceve notifiche. */
  prefs: PushPrefs | null;
}

export const accountOrderInput = z.strictObject({
  ids: z.array(id).min(1).max(500),
});

/** Quanto è costato un investimento e come riconoscerne le cedole. */
export const investmentInput = z.strictObject({
  purchases: z
    .array(
      z.strictObject({
        date: date.nullable(),
        nominal: positive.nullable(),
        amount: positive,
      }),
    )
    .max(500),
  /** Come si chiama nei movimenti; vuoto se si riconosce da solo. */
  incomeMatch: z
    .string()
    .trim()
    .min(3, 'Scrivi almeno tre caratteri.')
    .max(80)
    .nullable(),
});
/** I valori passati: il prezzo se il titolo è quotato, altrimenti gli euro. */
export const pastValuesInput = z.strictObject({
  rows: z
    .array(
      z.strictObject({
        date,
        value: z
          .number()
          .positive()
          .max(MAX_CENTS / 100),
      }),
    )
    .max(MAX_IMPORT_ROWS),
});

export const categoryInput = z.strictObject({
  name,
  parentId: id.nullable(),
  icon: z.string().max(40).nullable(),
  excluded: z.boolean(),
  /**
   * Di entrate (stipendio, affitti incassati) invece che di spesa. Vale per le
   * categorie principali; se manca, non cambia.
   */
  income: z.boolean().optional(),
});

export const ruleInput = z.strictObject({
  matchText: z.string().trim().min(2, 'Scrivi almeno due caratteri.').max(200),
  categoryId: id,
});

/** Il nome che unisce più movimenti eccezionali, per esempio «Trasloco». */
const event = z
  .string()
  .trim()
  .max(80)
  .transform((text) => text || null)
  .nullable();
/** La parte eccezionale, senza segno: `null` non deciso, 0 movimento normale. */
const exceptional = z.int().min(0).max(MAX_CENTS).nullable();
/** Denaro di un figlio: per lui, in prestito, ripreso senza restituirlo, restituito. */
const childUse = z.enum(['own', 'loan', 'taken', 'repaid']);
export type ChildUse = z.infer<typeof childUse>;

export const transactionInput = z
  .strictObject({
    date,
    description,
    amount: signed,
    accountId: id,
    categoryId: id.nullable(),
    paidBy: id.nullable(),
    notes,
    excluded: z.boolean(),
    /** Se mancano, non cambiano. */
    exceptional: exceptional.optional(),
    event: event.optional(),
    childUse: childUse.nullable().optional(),
  })
  .refine((value) => (value.exceptional ?? 0) <= Math.abs(value.amount), {
    message: 'La parte eccezionale supera l’importo.',
    path: ['exceptional'],
  });

/**
 * L'id lo sceglie il browser quando apre la finestra: se la risposta si perde
 * e la persona riprova, il secondo salvataggio ritrova il primo invece di
 * aggiungere un doppione.
 */
const newId = z.uuid().optional();
export const transactionCreateInput = transactionInput.safeExtend({
  id: newId,
});

/** La foto di uno scontrino, già rimpicciolita dal telefono. */
export const receiptInput = z.strictObject({
  image: z
    .string()
    .max(4_000_000, 'La foto è troppo grande.')
    .regex(/^data:image\/jpeg;base64,[\w+/]+=*$/, 'La foto non è valida.'),
});

const ids = z.array(id).min(1).max(5000);
export const bulkInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('category'),
    ids,
    categoryId: id.nullable(),
  }),
  z.strictObject({ action: z.literal('paidBy'), ids, paidBy: id.nullable() }),
  z.strictObject({
    action: z.literal('excluded'),
    ids,
    excluded: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('exceptional'),
    ids,
    /** Tutto l'importo, oppure niente: il movimento è normale. */
    exceptional: z.boolean(),
    event,
    /** Si aggiunge davanti alle note che ci sono già. */
    notes: notes.optional(),
  }),
  z.strictObject({ action: z.literal('childUse'), ids, childUse }),
  z.strictObject({ action: z.literal('delete'), ids }),
]);

export const transferInput = z
  .strictObject({
    date,
    description,
    amount: positive,
    fromAccountId: id,
    toAccountId: id,
    notes,
    /** Vale per il lato del figlio. */
    childUse: childUse.optional(),
  })
  .refine((value) => value.fromAccountId !== value.toAccountId, {
    message: 'Scegli due conti diversi.',
    path: ['toAccountId'],
  });
export const transferCreateInput = transferInput.safeExtend({ id: newId });
/** Movimenti che un trasferimento nuovo aveva preso, da lasciare come erano. */
export const transferSeparateInput = z.strictObject({
  ids: z.array(id).min(1).max(2),
  date,
  description,
});
export const transferLinkInput = z.strictObject({ firstId: id, secondId: id });
export const transferFromInput = z.strictObject({
  transactionId: id,
  accountId: id,
});

/** Null: come le altre, o nessuno se non è attiva. */
const remindDays = z
  .literal([NEVER, ...REMINDER_DAYS])
  .nullable()
  .default(null);
export const recurringInput = z.strictObject({
  description,
  amount: signed,
  accountId: id,
  categoryId: id.nullable(),
  paidBy: id.nullable(),
  frequency: z.enum(FREQUENCIES),
  nextDate: date,
  active: z.boolean(),
  notes,
  /** Nomi da cercare nei movimenti, separati da virgole. */
  matchText: z
    .string()
    .trim()
    .max(200)
    .refine(
      (value) =>
        value
          .split(',')
          .every((name) => (name.match(/\p{L}/gu) ?? []).length > 2),
      'Ogni nome da cercare deve avere almeno tre lettere.',
    )
    .nullable(),
  variable: z.boolean(),
  lastDate: date.nullable(),
  remindDays,
});
/** Con lo stesso id, riprovare aggiorna la scadenza invece di farne un'altra. */
export const recurringCreateInput = recurringInput.extend({ id: newId });
export const reminderInput = z.strictObject({ remindDays });
/** `dueDate` è la scadenza che l'utente vedeva: evita doppie conferme. */
export const recurringConfirmInput = z.strictObject({
  dueDate: date,
  date,
  amount: signed,
});
export const recurringSkipInput = z.strictObject({ dueDate: date });

export const budgetInput = z.strictObject({
  categoryId: id,
  month,
  amount: z.int().min(0).max(MAX_CENTS),
});

const importRow = z.strictObject({
  /** Presente solo nei CSV esportati da Cash. */
  id: z.uuid().optional(),
  accountId: id,
  date,
  time: time.optional(),
  description,
  amount: signed,
  categoryId: id.nullable(),
  paidBy: id.nullable(),
  notes,
  excluded: z.boolean(),
  exceptional: exceptional.optional(),
  event: event.optional(),
  childUse: childUse.nullable().optional(),
  transferId: z.uuid().nullable(),
});
export const importInput = z.strictObject({
  fileName: z.string().max(255),
  rows: z.array(importRow).min(1).max(MAX_IMPORT_ROWS),
  /** Periodo coperto dall'estratto, quando il file riguarda un solo conto. */
  coverage: z
    .strictObject({ accountId: id, from: date, to: date })
    .refine((value) => value.from <= value.to, 'Periodo non valido.')
    .nullable(),
});

/** Un accesso nuovo, per un conto di Cash, oppure il rinnovo di uno esistente. */
export const bankConnectInput = z.union([
  z.strictObject({ accountId: id }),
  z.strictObject({ connectionId: id }),
]);
export const bankAppInput = z.strictObject({
  appId: z.uuid('Il codice dell’app non è valido.'),
  privateKey: z.string().min(1, 'Scegli il file .pem.').max(10_000),
});
export const bankDraftInput = z.strictObject({
  publicKey: z
    .string()
    .regex(/^-----BEGIN PUBLIC KEY-----\n[\w+/=\n]+\n-----END PUBLIC KEY-----$/)
    .max(2_000),
  privateKey: z
    .string()
    .startsWith('-----BEGIN PRIVATE KEY-----\n')
    .max(10_000),
});
export const bankRegisterInput = z.strictObject({
  /** Il comando copiato dal pannello di Enable Banking. */
  command: z.string().max(20_000),
  email: z.email('Scrivi un indirizzo email valido.').max(200),
});
export const bankCheckInput = z.strictObject({
  appId: z
    .string()
    .trim()
    .pipe(z.uuid('Il codice dell’app non è valido.'))
    .optional(),
});
export const bankAccountInput = z.strictObject({ accountId: id.nullable() });

export type AccountInput = z.infer<typeof accountInput>;
export type AccountUpdate = z.infer<typeof accountUpdateInput>;
export type InvestmentInput = z.infer<typeof investmentInput>;
export type PastValuesInput = z.infer<typeof pastValuesInput>;
export type CategoryInput = z.infer<typeof categoryInput>;
export type RuleInput = z.infer<typeof ruleInput>;
export type MemberInput = z.input<typeof memberInput>;
export type HolderInput = z.input<typeof holderInput>;
export type TransactionInput = z.infer<typeof transactionInput>;
export type TransactionCreate = z.infer<typeof transactionCreateInput>;
export type BulkInput = z.infer<typeof bulkInput>;
export type TransferInput = z.infer<typeof transferInput>;
export type TransferCreate = z.infer<typeof transferCreateInput>;
/** Il trasferimento salvato e i movimenti già presenti che ha preso con sé. */
export interface TransferResult {
  id: string;
  linked: Pick<
    Transaction,
    'id' | 'date' | 'description' | 'amount' | 'accountId'
  >[];
}
export type RecurringInput = z.infer<typeof recurringInput>;
export type RecurringCreate = z.infer<typeof recurringCreateInput>;
export type BudgetInput = z.infer<typeof budgetInput>;
export type ImportRow = z.infer<typeof importRow>;
export type ImportInput = z.infer<typeof importInput>;

export interface Member {
  id: string;
  /** `null` finché la persona non entra in Cash. */
  email: string | null;
  /** L'email con cui entrerà, se è già stata indicata. */
  pendingEmail: string | null;
  name: string;
  child: boolean;
  birthDate: string | null;
}
/** Chi sta usando Cash, con le preferenze che vede solo chi le ha scelte. */
export interface Me extends Member {
  /** I conti da vedere all'apertura, come in `Scope`. */
  home: string;
}
/** Chi può entrare in Cash, letto dalla policy di Access. */
export interface AccessState {
  /** Cash può aggiornare Access. Se no, si fa a mano su Cloudflare. */
  ready: boolean;
  /** Chi guarda può decidere gli accessi. */
  admin: boolean;
  /** Per ogni persona con un'email, tranne chi amministra; vuoto per gli altri. */
  members: Record<string, 'allowed' | 'denied'>;
}
export interface Account extends AccountInput {
  id: string;
  /** È di un figlio: non conta nei totali della famiglia. */
  child: boolean;
  inChildName: boolean | null;
  /** Saldo iniziale più tutti i movimenti. */
  balance: number;
  count: number;
  /** Quando è stata letta l'ultima quotazione. */
  quotedAt: string | null;
  incomeMatch: string | null;
  /** Cedola periodica in percentuale, ogni quanti mesi e scadenza del titolo. */
  couponRate: number | null;
  couponMonths: number | null;
  maturity: string | null;
}
/**
 * Con un prezzo, `amount` è il valore di quel giorno; senza, è il saldo iniziale
 * in vigore da allora, a cui si sommano i movimenti.
 */
export interface AccountValue {
  accountId: string;
  date: string;
  amount: number;
  price: number | null;
  source: 'quote' | 'manual' | 'past';
}
export interface Purchase {
  accountId: string;
  date: string | null;
  nominal: number | null;
  amount: number;
}
/** Un accredito che sembra una cedola o un dividendo. */
export interface Coupon {
  accountId: string;
  date: string;
  amount: number;
  text: string;
}
/** La storia dei conti, per il patrimonio nel tempo. Tutto in ordine di data. */
export interface Wealth {
  values: AccountValue[];
  purchases: Purchase[];
  coupons: Coupon[];
  /** Somma dei movimenti di ogni giorno; `transferred` solo i trasferimenti. */
  moves: {
    accountId: string;
    date: string;
    amount: number;
    transferred: number;
  }[];
  /** Il giorno in cui è stato creato ogni conto. */
  created: Record<string, string>;
}
export interface Category extends CategoryInput {
  id: string;
  income: boolean;
}
export interface Rule extends RuleInput {
  id: string;
}
export interface Transaction extends TransactionInput {
  id: string;
  exceptional: number | null;
  event: string | null;
  childUse: ChildUse | null;
  time: string | null;
  createdBy: string;
  transferId: string | null;
  /** Il conto dall'altra parte del trasferimento. */
  transferAccountId: string | null;
  imported: boolean;
  /** Viene da una banca collegata: importo e conto non si cambiano. */
  synced: boolean;
  /** Forse è un giroconto con questo movimento: lo decide una persona. */
  hintId: string | null;
  hintAccountId: string | null;
}
export interface Recurring extends RecurringInput {
  id: string;
  /** Ultimo pagamento abbinato. */
  paidDate: string | null;
  /** L'importo prima dell'ultimo cambio di prezzo, e da quando è cambiato. */
  previousAmount: number | null;
  changedDate: string | null;
}
/** La somma dei movimenti eccezionali con lo stesso nome, di ogni periodo. */
export interface EventTotal {
  name: string;
  amount: number;
  count: number;
}
/** Una spesa che si ripete, da confermare o scartare. */
export interface Suggestion {
  merchant: string;
  description: string;
  amount: number;
  accountId: string;
  categoryId: string | null;
  frequency: Frequency;
  nextDate: string;
  variable: boolean;
  payments: number;
}
/** Vale da `month` in poi, finché un'altra riga della categoria la sostituisce. */
export type Budget = BudgetInput;
export interface AccountImport {
  accountId: string;
  from: string;
  to: string;
  fileName: string;
  added: number;
  createdAt: string;
}

/** Un accesso alla banca: una famiglia può averne più d'uno, anche nella stessa. */
export interface BankConnection {
  id: string;
  bank: string;
  /** Chi ha dato il consenso, l'unico che può rinnovarlo. */
  memberId: string;
  validUntil: string;
  lastSyncAt: string | null;
  lastError: string | null;
}
/** I conti di Cash adatti a un conto della banca; `CARD` è una carta di credito. */
export const canReceive = (bankKind: string, kind: Account['kind']): boolean =>
  kind === 'card' ||
  (bankKind !== 'CARD' && (kind === 'bank' || kind === 'savings'));
/** Un conto visto dalla banca, collegato o no a un conto di Cash. */
/**
 * Quante righe l'ultima lettura della banca non ha importato, per motivo:
 * non in euro, in una forma che Cash non sa leggere, senza il verso.
 */
export interface Skipped {
  currency?: number;
  shape?: number;
  sign?: number;
}
export interface BankAccount {
  id: string;
  connectionId: string;
  name: string;
  kind: string;
  accountId: string | null;
  available: boolean;
  balance: number | null;
  balanceDate: string | null;
  /** Il saldo disponibile, se la banca lo dà. */
  spendable: number | null;
  /** Pagamenti non ancora registrati: non sono movimenti e non contano. */
  pending: PendingPayment[];
  /** Il primo giorno dello storico recuperato; `null`: non ancora. */
  historyFrom: string | null;
  historyAdded: number;
  /** Lo storico si può leggere adesso, senza una nuova autorizzazione. */
  historyPending: boolean;
  skipped: Skipped;
  /** Fino a che giorno sono arrivati i movimenti; `null`: mai letti. */
  syncedTo: string | null;
}
/** Un passo del recupero dello storico; `read` quando un conto è completo. */
export interface HistoryStep {
  done: boolean;
  read?: { accountId: string; from: string; added: number };
}
export interface PendingPayment {
  date: string;
  amount: number;
  description: string;
}
/** L'app di Enable Banking che sto registrando con la procedura guidata. */
export interface BankAppDraft {
  /** `null` finché non è registrata. */
  appId: string | null;
  publicKey: string;
}
export interface Automation {
  /** Con quali chiavi di Enable Banking collego le mie banche; `null`: nessuna. */
  bankApp: 'own' | 'worker' | null;
  bankAppDraft: BankAppDraft | null;
  /** Il Worker può custodire la chiave di ciascuno. */
  canStoreKeys: boolean;
  connections: BankConnection[];
  bankAccounts: BankAccount[];
  /** Indirizzo a cui inoltrare le ricevute PayPal. */
  receiptsAddress: string | null;
  /** Conferma chiesta da Gmail prima di attivare l'inoltro. */
  forwardingConfirmation: string | null;
  lastReceiptAt: string | null;
  /** L'ultima volta che il lavoro del mattino è arrivato in fondo. */
  dailyAt: string | null;
  /** L'ultima ricevuta PayPal arrivata che Cash non ha saputo leggere. */
  receiptUnreadAt: string | null;
}

export type TaxReturnInput = z.infer<typeof taxReturnInput>;
export type TaxRate = z.infer<typeof taxRateInput>;
export interface TaxReturn extends TaxReturnInput {
  id: string;
}

/** Tutto tranne i movimenti, che si leggono per periodo. */
export interface Bootstrap {
  me: Me;
  members: Member[];
  accounts: Account[];
  categories: Category[];
  rules: Rule[];
  recurring: Recurring[];
  suggestions: Suggestion[];
  /** Gli eventi delle spese eccezionali, dal più recente. */
  events: EventTotal[];
  /** Spese grandi e insolite: Cash chiede se si ripeteranno. */
  unusual: Transaction[];
  /** Prestiti e restituzioni dei figli, e i passaggi ancora da spiegare. */
  childMoves: Transaction[];
  /** Giroconti proposti e non ancora decisi, e la data del più recente. */
  transferHints: { count: number; latest: string | null };
  budgets: Budget[];
  taxReturns: TaxReturn[];
  imports: AccountImport[];
  years: number[];
  /** Cash può leggere le foto degli scontrini. */
  canScan: boolean;
  automation: Automation;
}
export interface ImportResult {
  added: number;
  present: number;
}
