export interface VisitSigns {
  /** L'ha già chiuso, questa persona su questo dispositivo. */
  seen: boolean;
  /** Senza conti accoglie già la Panoramica vuota. */
  hasAccounts: boolean;
  /** Ha scelto da dove aprire Cash. */
  choseHome: boolean;
  /** Ha già usato l'occhio su questo dispositivo. */
  usedEye: boolean;
  /** Riceve già i promemoria su questo dispositivo. */
  reminded: boolean;
}

/**
 * Cash non sa da quando una persona lo usa. Il benvenuto compare una volta sola
 * a chiunque, tranne a chi conosce già ciò che spiega.
 */
export const shouldWelcome = ({
  seen,
  hasAccounts,
  choseHome,
  usedEye,
  reminded,
}: VisitSigns): boolean =>
  hasAccounts && !seen && !choseHome && !usedEye && !reminded;
