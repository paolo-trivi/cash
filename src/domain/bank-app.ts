/** I dati con cui si registra Cash su Enable Banking. */
export interface BankAppDetails {
  name: string;
  description: string;
  redirectUrl: string;
  email: string;
  privacyUrl: string;
  termsUrl: string;
}

const NOTICE =
  'https://github.com/paolo-trivi/cash/blob/main/docs/informativa.md';

export const bankAppDetails = (
  origin: string,
  email: string,
): BankAppDetails => ({
  name: 'Cash',
  description: 'App privata per i conti di casa, usata solo dalla famiglia',
  redirectUrl: `${origin}/api/bank/callback`,
  email,
  privacyUrl: `${NOTICE}#dati-personali`,
  termsUrl: `${NOTICE}#condizioni`,
});
