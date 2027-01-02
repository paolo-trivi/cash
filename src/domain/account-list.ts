/** Il saldo parte solo se è cambiato: quello vecchio lo ricalcola il server. */
export const changedBalance = (
  cents: number,
  current: number,
): { balance?: number } => (cents === current ? {} : { balance: cents });
