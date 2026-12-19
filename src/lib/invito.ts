// Promozione "Porta 3 officine": codice invito nel link di registrazione.
// Il link è https://www.myofficinai.it/?invito=CODICE; il codice resta
// salvato nel browser finché l'officina non completa la registrazione.

const CHIAVE = 'officinai_codice_invito';

export function linkInvito(codice: string): string {
  return `https://www.myofficinai.it/?invito=${encodeURIComponent(codice)}`;
}

/** Se l'indirizzo contiene ?invito=..., salva il codice e lo restituisce. */
export function codiceInvitoDaUrl(): string | null {
  try {
    const codice = new URLSearchParams(window.location.search).get('invito');
    if (!codice) return null;
    const pulito = codice.trim().toUpperCase().slice(0, 20);
    localStorage.setItem(CHIAVE, pulito);
    return pulito;
  } catch {
    return null;
  }
}

export function codiceInvitoSalvato(): string {
  try {
    return localStorage.getItem(CHIAVE) || '';
  } catch {
    return '';
  }
}

export function dimenticaCodiceInvito() {
  try {
    localStorage.removeItem(CHIAVE);
  } catch {
    /* niente da fare */
  }
}
