-- ============================================
-- OfficinAI - Migrazione 049
-- Test di sicurezza con 2 officine di prova (18/12/2026), eseguito in una
-- transazione annullata, ha trovato tre modi per vedere i dati di
-- un'altra officina. Questa migrazione li chiude.
--
-- 1) Richiesta di unione finta. Chiunque si registra puo' inserire una
--    riga utenti con attivo=false sull'officina di un altro (la policy
--    di insert lo permette, serve alla pagina "Unisciti a un'officina").
--    Ma le policy di tutte le tabelle controllano solo l'email, non
--    attivo: la richiesta ancora da approvare dava subito accesso in
--    lettura e scrittura a clienti, appuntamenti, fatture... e la
--    persona poteva perfino approvarsi da sola (UPDATE attivo=true).
--    Lo stesso valeva per un dipendente disattivato dal titolare.
--    Correzione: mia_officina_id() restituisce solo righe attive. Le
--    policy di tutte le altre tabelle leggono utenti passando dalla RLS
--    di utenti (utenti_staff, basata su mia_officina_id), quindi chi non
--    e' attivo non vede piu' nessuna riga utenti e perde ogni accesso.
--    Il titolare continua a vedere le richieste in attesa della propria
--    officina, perche' la sua riga e' attiva.
--    Va qui e non solo in 047: il workflow riesegue tutte le migrazioni
--    a ogni deploy, in ordine, e questa deve venire dopo.
--
-- 2) Auto-promozione ad amministratore. utenti_staff permette di
--    modificare la propria riga senza limiti sui campi: bastava
--    UPDATE utenti SET is_admin = true per vedere i dati di TUTTE le
--    officine. Correzione: trigger che impedisce di impostare is_admin
--    a chi non e' gia' amministratore (dal sito; il SQL Editor e le
--    funzioni server restano libere).
--
-- 3) Dati in chiaro senza login. officine era leggibile per intero da
--    chiunque (anche p_iva, aruba_username, note_admin): le pagine di
--    registrazione servono solo id, nome, indirizzo. contatti_landing
--    (i contatti arrivati dal sito) era leggibile da qualsiasi utente
--    collegato, di qualsiasi officina: ora solo dall'amministratore.
--
-- Idempotente: sicura da eseguire piu' volte.
-- ============================================

-- ---- 1) solo utenti attivi ----
CREATE OR REPLACE FUNCTION mia_officina_id()
RETURNS SETOF uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT officina_id FROM utenti
  WHERE email = auth.jwt()->>'email' AND attivo = true;
$$;

REVOKE EXECUTE ON FUNCTION mia_officina_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION mia_officina_id() TO authenticated;

-- Chi ha una richiesta in attesa non vede piu' la propria riga: il
-- login usa questa funzione per mostrare "in attesa di approvazione"
-- invece di "utente non trovato". Restituisce solo true/false.
CREATE OR REPLACE FUNCTION mio_account_in_attesa()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM utenti
    WHERE email = auth.jwt()->>'email' AND attivo = false
  );
$$;

REVOKE EXECUTE ON FUNCTION mio_account_in_attesa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION mio_account_in_attesa() TO authenticated;

-- ---- 2) is_admin non auto-assegnabile ----
CREATE OR REPLACE FUNCTION blocca_auto_promozione_admin()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated')
     AND NEW.is_admin IS TRUE
     AND (TG_OP = 'INSERT' OR OLD.is_admin IS DISTINCT FROM TRUE)
     AND NOT EXISTS (
       SELECT 1 FROM utenti
       WHERE email = auth.jwt()->>'email' AND is_admin = true AND attivo = true
     )
  THEN
    RAISE EXCEPTION 'Non autorizzato.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_blocca_auto_promozione_admin ON utenti;
CREATE TRIGGER trg_blocca_auto_promozione_admin
  BEFORE INSERT OR UPDATE ON utenti
  FOR EACH ROW EXECUTE FUNCTION blocca_auto_promozione_admin();

-- ---- 3) meno dati pubblici ----
REVOKE SELECT ON officine FROM anon;
GRANT SELECT (id, nome, indirizzo) ON officine TO anon;

DROP POLICY IF EXISTS auth_read_contatti ON contatti_landing;
CREATE POLICY auth_read_contatti ON contatti_landing FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM utenti
    WHERE utenti.email = auth.jwt()->>'email' AND utenti.is_admin = true
  ));

-- Funzioni lanciate solo da pg_cron (come postgres) o riservate
-- all'amministratore: nessun motivo di esporle a chi non e' collegato.
REVOKE EXECUTE ON FUNCTION elimina_officina_definitivamente(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION elimina_officina_definitivamente(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION snapshot_giornaliero() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION genera_promemoria_appuntamenti() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION notifica_tagliandi_dovuti() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION notifica_scadenze_clienti() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
