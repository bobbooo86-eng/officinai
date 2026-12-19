// Avviso globale quando un salvataggio sul database non riesce.
// Prima molti salvataggi ignoravano l'errore: l'utente vedeva la modifica
// a schermo ma non era stata registrata. Ora compare un avviso rosso.

export const EVENTO_ERRORE_SALVATAGGIO = 'officinai:errore-salvataggio';

type RisultatoSupabase = { error: { message: string } | null };

export function segnalaErroreSalvataggio(dettaglio?: string) {
  window.dispatchEvent(new CustomEvent(EVENTO_ERRORE_SALVATAGGIO, { detail: dettaglio ?? '' }));
}

/** Restituisce il risultato così com'è; se c'è un errore mostra l'avviso. */
export function controlla<T extends RisultatoSupabase>(risultato: T): T {
  if (risultato.error) {
    console.error('[salvataggio]', risultato.error.message);
    segnalaErroreSalvataggio(risultato.error.message);
  }
  return risultato;
}
