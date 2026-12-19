-- ============================================================================
-- 049 – Sicurezza multi-tenant e ruoli
--
-- Problemi chiusi (verificati con test prima della correzione):
--  1. Le policy "staff" controllavano solo che l'email fosse in utenti, non
--     che l'utente fosse ATTIVO: chiunque si registrava "in attesa" in
--     un'officina altrui (permesso ad anon) ne leggeva subito tutti i dati.
--  2. Qualsiasi dipendente poteva aggiornare la propria riga di utenti e
--     mettersi is_admin = true (admin di tutta la piattaforma).
--  3. officine leggibile da anonimi (email, P.IVA, CF, note_admin, ...).
--  4. Il cliente poteva modificare qualsiasi campo di appuntamenti e
--     preventivi (prezzi, righe, stato).
--  5. Inserimenti con WITH CHECK (true) su clienti, veicoli, officine,
--     recensioni e notifiche; contatti_landing leggibile da ogni utente.
--  6. Nessun ruolo nel database: l'operaio vedeva cassa, acquisti e staff.
--
-- Struttura:
--  - funzioni SECURITY DEFINER per chi sei (officina, ruolo, admin, cliente),
--    così le policy non si richiamano a vicenda in modo ricorsivo;
--  - per ogni tabella si cancellano TUTTE le policy esistenti e si ricreano
--    da zero: il risultato non dipende da cosa hanno creato le migrazioni
--    precedenti (che il workflow rilancia a ogni push);
--  - trigger che bloccano i campi protetti anche quando la riga è
--    modificabile (is_admin, ruolo, attivo, piano, campi del cliente).
--
-- Idempotente: si può rieseguire.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Funzioni di identità
-- ---------------------------------------------------------------------------

-- Officina dell'utente collegato, SOLO se attivo.
CREATE OR REPLACE FUNCTION public.mia_officina_id()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT officina_id FROM utenti
  WHERE email = auth.jwt()->>'email' AND attivo = true;
$$;

-- Id delle righe utenti (attive) dell'utente collegato.
CREATE OR REPLACE FUNCTION public.miei_utenti_id()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM utenti WHERE email = auth.jwt()->>'email' AND attivo = true;
$$;

CREATE OR REPLACE FUNCTION public.sono_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM utenti
    WHERE email = auth.jwt()->>'email' AND attivo = true AND is_admin = true
  );
$$;

-- Ruolo nell'officina indicata (attivo), o NULL.
CREATE OR REPLACE FUNCTION public.mio_ruolo(p_officina_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT ruolo FROM utenti
  WHERE email = auth.jwt()->>'email' AND attivo = true AND officina_id = p_officina_id
  ORDER BY (ruolo = 'titolare') DESC
  LIMIT 1;
$$;

-- Titolare dell'officina (o admin di piattaforma).
CREATE OR REPLACE FUNCTION public.sono_titolare_di(p_officina_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.sono_admin() OR public.mio_ruolo(p_officina_id) = 'titolare';
$$;

-- Titolare o reception: chi gestisce soldi e amministrazione (non l'operaio).
CREATE OR REPLACE FUNCTION public.sono_gestore_di(p_officina_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.sono_admin() OR public.mio_ruolo(p_officina_id) IN ('titolare', 'reception');
$$;

-- Schede cliente dell'utente collegato (portale cliente).
CREATE OR REPLACE FUNCTION public.miei_clienti_id()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM clienti
  WHERE email IS NOT NULL AND email <> '' AND email = auth.jwt()->>'email';
$$;

-- Appuntamento di un'officina in cui l'utente è staff attivo.
CREATE OR REPLACE FUNCTION public.appuntamento_della_mia_officina(p_appuntamento_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM appuntamenti a
    WHERE a.id = p_appuntamento_id
      AND a.officina_id IN (SELECT public.mia_officina_id())
  );
$$;

-- Appuntamento di un cliente collegato.
CREATE OR REPLACE FUNCTION public.appuntamento_mio_da_cliente(p_appuntamento_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM appuntamenti a
    WHERE a.id = p_appuntamento_id
      AND a.cliente_id IN (SELECT public.miei_clienti_id())
  );
$$;

-- Usate dalle policy di registrazione (anon non può leggere le tabelle).
CREATE OR REPLACE FUNCTION public.officina_appena_creata(p_officina_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM officine
    WHERE id = p_officina_id AND created_at > now() - interval '15 minutes'
  );
$$;

CREATE OR REPLACE FUNCTION public.officina_attiva(p_officina_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM officine WHERE id = p_officina_id AND archiviata IS NOT TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.cliente_appena_creato(p_cliente_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM clienti
    WHERE id = p_cliente_id AND created_at > now() - interval '15 minutes'
  );
$$;

-- Elenco pubblico delle officine (solo id, nome, indirizzo) per le pagine
-- "Lavoro in un'officina" e "Sono un cliente". Sostituisce la lettura
-- anonima dell'intera tabella officine.
CREATE OR REPLACE FUNCTION public.cerca_officine(p_testo text DEFAULT NULL)
RETURNS TABLE (id uuid, nome text, indirizzo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.nome, o.indirizzo
  FROM officine o
  WHERE o.archiviata IS NOT TRUE
    AND (p_testo IS NULL OR p_testo = '' OR o.nome ILIKE '%' || p_testo || '%')
  ORDER BY o.nome
  LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.mia_officina_id() FROM public;
GRANT EXECUTE ON FUNCTION
  public.mia_officina_id(), public.miei_utenti_id(), public.sono_admin(),
  public.mio_ruolo(uuid), public.sono_titolare_di(uuid), public.sono_gestore_di(uuid),
  public.miei_clienti_id(), public.appuntamento_della_mia_officina(uuid),
  public.appuntamento_mio_da_cliente(uuid)
TO authenticated;
GRANT EXECUTE ON FUNCTION
  public.officina_appena_creata(uuid), public.officina_attiva(uuid),
  public.cliente_appena_creato(uuid), public.cerca_officine(text)
TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Cancella TUTTE le policy esistenti sulle tabelle public
-- ---------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $$;

-- RLS attiva ovunque (anche su tabelle future create prima di questa)
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'r' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Policy
-- ---------------------------------------------------------------------------

-- Tabelle con officina_id, accesso completo allo staff attivo dell'officina
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'casi_ai', 'fatture', 'magazzino', 'notifiche_wa', 'promemoria_nascosti',
    'promemoria_personali', 'schede_lavoro', 'clienti', 'appuntamenti'
  ] LOOP
    EXECUTE format($f$
      CREATE POLICY %I ON public.%I FOR ALL TO authenticated
      USING (officina_id IN (SELECT public.mia_officina_id()))
      WITH CHECK (officina_id IN (SELECT public.mia_officina_id()))
    $f$, t || '_staff', t);
  END LOOP;
END $$;

-- Soldi e amministrazione: solo titolare e reception (non l'operaio)
CREATE POLICY movimenti_gestori ON public.movimenti FOR ALL TO authenticated
  USING (public.sono_gestore_di(officina_id))
  WITH CHECK (public.sono_gestore_di(officina_id));
CREATE POLICY acquisti_fornitori_ricambi_gestori ON public.acquisti_fornitori_ricambi FOR ALL TO authenticated
  USING (public.sono_gestore_di(officina_id))
  WITH CHECK (public.sono_gestore_di(officina_id));
CREATE POLICY impostazioni_email_gestori ON public.impostazioni_email FOR ALL TO authenticated
  USING (public.sono_gestore_di(officina_id))
  WITH CHECK (public.sono_gestore_di(officina_id));

-- Gestione staff: solo il titolare
CREATE POLICY inviti_staff_titolare ON public.inviti_staff FOR ALL TO authenticated
  USING (public.sono_titolare_di(officina_id))
  WITH CHECK (public.sono_titolare_di(officina_id));

-- Abbonamento: lo staff lo legge (serve per sapere se è scaduto), scrive
-- solo l'admin; la prova si crea alla registrazione.
CREATE POLICY abbonamenti_staff_select ON public.abbonamenti FOR SELECT TO authenticated
  USING (officina_id IN (SELECT public.mia_officina_id()));
CREATE POLICY abbonamenti_admin ON public.abbonamenti FOR ALL TO authenticated
  USING (public.sono_admin()) WITH CHECK (public.sono_admin());
CREATE POLICY abbonamenti_registrazione ON public.abbonamenti FOR INSERT TO anon, authenticated
  WITH CHECK (
    stato = 'trial'
    AND public.officina_appena_creata(officina_id)
    AND (
      (piano = 'lancio' AND public.posti_lancio_rimasti() > 0
        AND data_fine <= now() + interval '2 months 1 day')
      OR (piano = 'base' AND data_fine <= now() + interval '1 month 1 day')
    )
  );

CREATE POLICY pagamenti_staff_select ON public.pagamenti FOR SELECT TO authenticated
  USING (public.sono_gestore_di(officina_id));
CREATE POLICY pagamenti_admin ON public.pagamenti FOR SELECT TO authenticated
  USING (public.sono_admin());

-- Officine
CREATE POLICY officine_staff_select ON public.officine FOR SELECT TO authenticated
  USING (id IN (SELECT public.mia_officina_id()));
CREATE POLICY officine_staff_update ON public.officine FOR UPDATE TO authenticated
  USING (id IN (SELECT public.mia_officina_id()))
  WITH CHECK (id IN (SELECT public.mia_officina_id()));
CREATE POLICY officine_admin ON public.officine FOR ALL TO authenticated
  USING (public.sono_admin()) WITH CHECK (public.sono_admin());
-- Registrazione di una nuova officina (anche prima della conferma email)
CREATE POLICY officine_registrazione ON public.officine FOR INSERT TO anon, authenticated
  WITH CHECK (archiviata IS NOT TRUE AND note_admin IS NULL AND coalesce(piano, 'trial') = 'trial');

-- Utenti
CREATE POLICY utenti_colleghi_select ON public.utenti FOR SELECT TO authenticated
  USING (officina_id IN (SELECT public.mia_officina_id()));
-- La propria riga anche se in attesa (serve per il messaggio "in attesa")
CREATE POLICY utenti_se_stesso_select ON public.utenti FOR SELECT TO authenticated
  USING (email = auth.jwt()->>'email');
CREATE POLICY utenti_admin_select ON public.utenti FOR SELECT TO authenticated
  USING (public.sono_admin());
-- Modifica: il titolare per tutta l'officina, ognuno per la propria riga
-- (i campi protetti sono bloccati dal trigger sotto)
CREATE POLICY utenti_update ON public.utenti FOR UPDATE TO authenticated
  USING (public.sono_titolare_di(officina_id) OR (email = auth.jwt()->>'email' AND attivo = true))
  WITH CHECK (public.sono_titolare_di(officina_id) OR (email = auth.jwt()->>'email' AND attivo = true));
CREATE POLICY utenti_delete ON public.utenti FOR DELETE TO authenticated
  USING (public.sono_titolare_di(officina_id));
-- Il titolare aggiunge dipendenti
CREATE POLICY utenti_titolare_insert ON public.utenti FOR INSERT TO authenticated
  WITH CHECK (public.sono_titolare_di(officina_id) AND is_admin IS NOT TRUE);
-- Richiesta di adesione (in attesa) o primo titolare di un'officina appena
-- creata. Una richiesta in attesa non dà accesso a niente finché il
-- titolare non la approva.
CREATE POLICY utenti_registrazione ON public.utenti FOR INSERT TO anon, authenticated
  WITH CHECK (
    is_admin IS NOT TRUE
    AND (
      (attivo = false AND public.officina_attiva(officina_id))
      OR (ruolo = 'titolare' AND NOT public.officina_ha_gia_utenti(officina_id)
          AND public.officina_appena_creata(officina_id))
    )
  );

-- Clienti
CREATE POLICY clienti_admin_select ON public.clienti FOR SELECT TO authenticated
  USING (public.sono_admin());
CREATE POLICY clienti_cliente_select ON public.clienti FOR SELECT TO authenticated
  USING (id IN (SELECT public.miei_clienti_id()));
-- Auto-registrazione del cliente
CREATE POLICY clienti_registrazione_anon ON public.clienti FOR INSERT TO anon
  WITH CHECK (public.officina_attiva(officina_id));
CREATE POLICY clienti_registrazione_auth ON public.clienti FOR INSERT TO authenticated
  WITH CHECK (public.officina_attiva(officina_id) AND email = auth.jwt()->>'email');

-- Veicoli (legati al cliente)
CREATE POLICY veicoli_staff ON public.veicoli FOR ALL TO authenticated
  USING (cliente_id IN (SELECT c.id FROM clienti c WHERE c.officina_id IN (SELECT public.mia_officina_id())))
  WITH CHECK (cliente_id IN (SELECT c.id FROM clienti c WHERE c.officina_id IN (SELECT public.mia_officina_id())));
CREATE POLICY veicoli_admin_select ON public.veicoli FOR SELECT TO authenticated
  USING (public.sono_admin());
CREATE POLICY veicoli_cliente_select ON public.veicoli FOR SELECT TO authenticated
  USING (cliente_id IN (SELECT public.miei_clienti_id()));
CREATE POLICY veicoli_cliente_insert ON public.veicoli FOR INSERT TO authenticated
  WITH CHECK (cliente_id IN (SELECT public.miei_clienti_id()));
CREATE POLICY veicoli_registrazione ON public.veicoli FOR INSERT TO anon
  WITH CHECK (public.cliente_appena_creato(cliente_id));

-- Appuntamenti: oltre allo staff, admin e portale cliente
CREATE POLICY appuntamenti_admin_select ON public.appuntamenti FOR SELECT TO authenticated
  USING (public.sono_admin());
CREATE POLICY appuntamenti_cliente_select ON public.appuntamenti FOR SELECT TO authenticated
  USING (cliente_id IN (SELECT public.miei_clienti_id()));
CREATE POLICY appuntamenti_cliente_insert ON public.appuntamenti FOR INSERT TO authenticated
  WITH CHECK (
    cliente_id IN (SELECT public.miei_clienti_id())
    AND officina_id = (SELECT c.officina_id FROM clienti c WHERE c.id = cliente_id)
  );
-- Il cliente aggiorna solo la risposta alla data proposta (trigger sotto)
CREATE POLICY appuntamenti_cliente_update ON public.appuntamenti FOR UPDATE TO authenticated
  USING (cliente_id IN (SELECT public.miei_clienti_id()))
  WITH CHECK (cliente_id IN (SELECT public.miei_clienti_id()));

-- Tabelle legate all'appuntamento
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accettazioni', 'foglio_lavoro', 'foto', 'messaggi', 'preventivi'] LOOP
    EXECUTE format($f$
      CREATE POLICY %I ON public.%I FOR ALL TO authenticated
      USING (public.appuntamento_della_mia_officina(appuntamento_id))
      WITH CHECK (public.appuntamento_della_mia_officina(appuntamento_id))
    $f$, t || '_staff', t);
  END LOOP;
END $$;

CREATE POLICY foto_cliente_select ON public.foto FOR SELECT TO authenticated
  USING (visibile_cliente = true AND public.appuntamento_mio_da_cliente(appuntamento_id));
CREATE POLICY messaggi_cliente_select ON public.messaggi FOR SELECT TO authenticated
  USING (public.appuntamento_mio_da_cliente(appuntamento_id));
CREATE POLICY messaggi_cliente_insert ON public.messaggi FOR INSERT TO authenticated
  WITH CHECK (public.appuntamento_mio_da_cliente(appuntamento_id));
CREATE POLICY preventivi_cliente_select ON public.preventivi FOR SELECT TO authenticated
  USING (public.appuntamento_mio_da_cliente(appuntamento_id));
-- Il cliente accetta/rifiuta soltanto (trigger sotto)
CREATE POLICY preventivi_cliente_update ON public.preventivi FOR UPDATE TO authenticated
  USING (public.appuntamento_mio_da_cliente(appuntamento_id))
  WITH CHECK (public.appuntamento_mio_da_cliente(appuntamento_id));

-- Legate al foglio di lavoro
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['difetti', 'ricambi_usati'] LOOP
    EXECUTE format($f$
      CREATE POLICY %I ON public.%I FOR ALL TO authenticated
      USING (foglio_lavoro_id IN (SELECT f.id FROM foglio_lavoro f
                                  WHERE public.appuntamento_della_mia_officina(f.appuntamento_id)))
      WITH CHECK (foglio_lavoro_id IN (SELECT f.id FROM foglio_lavoro f
                                  WHERE public.appuntamento_della_mia_officina(f.appuntamento_id)))
    $f$, t || '_staff', t);
  END LOOP;
END $$;

-- Notifiche
CREATE POLICY notifiche_staff_select ON public.notifiche FOR SELECT TO authenticated
  USING (utente_id IN (SELECT public.miei_utenti_id()));
CREATE POLICY notifiche_staff_update ON public.notifiche FOR UPDATE TO authenticated
  USING (utente_id IN (SELECT public.miei_utenti_id()))
  WITH CHECK (utente_id IN (SELECT public.miei_utenti_id()));
CREATE POLICY notifiche_staff_insert ON public.notifiche FOR INSERT TO authenticated
  WITH CHECK (officina_id IN (SELECT public.mia_officina_id()));
CREATE POLICY notifiche_cliente_select ON public.notifiche FOR SELECT TO authenticated
  USING (cliente_id IN (SELECT public.miei_clienti_id()));
CREATE POLICY notifiche_cliente_update ON public.notifiche FOR UPDATE TO authenticated
  USING (cliente_id IN (SELECT public.miei_clienti_id()))
  WITH CHECK (cliente_id IN (SELECT public.miei_clienti_id()));

CREATE POLICY notifiche_scadenze_inviate_staff_select ON public.notifiche_scadenze_inviate FOR SELECT TO authenticated
  USING (veicolo_id IN (SELECT v.id FROM veicoli v JOIN clienti c ON c.id = v.cliente_id
                        WHERE c.officina_id IN (SELECT public.mia_officina_id())));
CREATE POLICY whatsapp_inviati_staff_select ON public.whatsapp_inviati FOR SELECT TO authenticated
  USING (
    cliente_id IN (SELECT c.id FROM clienti c WHERE c.officina_id IN (SELECT public.mia_officina_id()))
    OR public.appuntamento_della_mia_officina(appuntamento_id)
  );

-- Scansioni OBD
CREATE POLICY scansioni_obd_staff ON public.scansioni_obd FOR ALL TO authenticated
  USING (officina_id IN (SELECT public.mia_officina_id()))
  WITH CHECK (officina_id IN (SELECT public.mia_officina_id()));
CREATE POLICY scansioni_obd_cliente_select ON public.scansioni_obd FOR SELECT TO authenticated
  USING (cliente_id IN (SELECT public.miei_clienti_id()));
CREATE POLICY scansioni_obd_cliente_insert ON public.scansioni_obd FOR INSERT TO authenticated
  WITH CHECK (
    cliente_id IN (SELECT public.miei_clienti_id())
    AND officina_id = (SELECT c.officina_id FROM clienti c WHERE c.id = cliente_id)
  );

-- Recensioni: le scrive solo un cliente dell'officina, le leggono lo staff
-- dell'officina e il cliente stesso
CREATE POLICY recensioni_staff_select ON public.recensioni FOR SELECT TO authenticated
  USING (officina_id IN (SELECT public.mia_officina_id()));
CREATE POLICY recensioni_cliente_select ON public.recensioni FOR SELECT TO authenticated
  USING (officina_id IN (SELECT c.officina_id FROM clienti c WHERE c.id IN (SELECT public.miei_clienti_id())));
CREATE POLICY recensioni_cliente_insert ON public.recensioni FOR INSERT TO authenticated
  WITH CHECK (officina_id IN (SELECT c.officina_id FROM clienti c WHERE c.id IN (SELECT public.miei_clienti_id())));

-- Contatti dalla homepage: scrive chiunque, legge solo l'admin
CREATE POLICY contatti_landing_insert ON public.contatti_landing FOR INSERT TO anon, authenticated
  WITH CHECK (true);
CREATE POLICY contatti_landing_admin_select ON public.contatti_landing FOR SELECT TO authenticated
  USING (public.sono_admin());

-- ---------------------------------------------------------------------------
-- 4. Trigger sui campi protetti
--    Valgono solo per le chiamate dall'app (ruoli anon/authenticated):
--    service_role (funzioni server, webhook Stripe) e SQL editor passano.
--    SECURITY INVOKER è necessario: con SECURITY DEFINER current_user
--    sarebbe il proprietario della funzione e il controllo non scatterebbe.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.proteggi_utenti()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.is_admin IS TRUE AND NOT public.sono_admin() THEN
      RAISE EXCEPTION 'Non autorizzato a creare un amministratore.';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin AND NOT public.sono_admin() THEN
    RAISE EXCEPTION 'Non autorizzato a modificare i permessi di amministratore.';
  END IF;
  IF (NEW.ruolo IS DISTINCT FROM OLD.ruolo
      OR NEW.attivo IS DISTINCT FROM OLD.attivo
      OR NEW.officina_id IS DISTINCT FROM OLD.officina_id
      OR NEW.email IS DISTINCT FROM OLD.email)
     AND NOT public.sono_titolare_di(OLD.officina_id) THEN
    RAISE EXCEPTION 'Solo il titolare può modificare ruolo, stato o email dei dipendenti.';
  END IF;
  IF NEW.officina_id IS DISTINCT FROM OLD.officina_id AND NOT public.sono_admin() THEN
    RAISE EXCEPTION 'Non si può spostare un dipendente in un''altra officina.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_proteggi_utenti ON public.utenti;
CREATE TRIGGER trg_proteggi_utenti BEFORE INSERT OR UPDATE ON public.utenti
  FOR EACH ROW EXECUTE FUNCTION public.proteggi_utenti();

CREATE OR REPLACE FUNCTION public.proteggi_officine()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.sono_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.piano IS DISTINCT FROM OLD.piano
     OR NEW.archiviata IS DISTINCT FROM OLD.archiviata
     OR NEW.note_admin IS DISTINCT FROM OLD.note_admin THEN
    RAISE EXCEPTION 'Piano, archiviazione e note admin li modifica solo l''amministratore.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_proteggi_officine ON public.officine;
CREATE TRIGGER trg_proteggi_officine BEFORE UPDATE ON public.officine
  FOR EACH ROW EXECUTE FUNCTION public.proteggi_officine();

-- Il cliente (non staff dell'officina) può solo accettare o rifiutare la
-- data proposta: data_ora diventa la data proposta, stato 'prenotato',
-- oppure si azzerano proposta e nota. Nient'altro.
CREATE OR REPLACE FUNCTION public.proteggi_appuntamenti_cliente()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  campi_cliente text[] := ARRAY['data_ora', 'stato', 'data_proposta', 'nota_officina'];
BEGIN
  IF current_user NOT IN ('anon', 'authenticated')
     OR OLD.officina_id IN (SELECT public.mia_officina_id())
     OR public.sono_admin() THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - campi_cliente) IS DISTINCT FROM (to_jsonb(OLD) - campi_cliente) THEN
    RAISE EXCEPTION 'Il cliente può solo rispondere alla data proposta.';
  END IF;
  IF NEW.stato IS DISTINCT FROM OLD.stato AND NEW.stato <> 'prenotato' THEN
    RAISE EXCEPTION 'Stato non consentito.';
  END IF;
  IF NEW.data_ora IS DISTINCT FROM OLD.data_ora AND NEW.data_ora IS DISTINCT FROM OLD.data_proposta THEN
    RAISE EXCEPTION 'Si può accettare solo la data proposta dall''officina.';
  END IF;
  IF NEW.data_proposta IS NOT NULL AND NEW.data_proposta IS DISTINCT FROM OLD.data_proposta THEN
    RAISE EXCEPTION 'Il cliente non può proporre date da qui.';
  END IF;
  IF NEW.nota_officina IS NOT NULL AND NEW.nota_officina IS DISTINCT FROM OLD.nota_officina THEN
    RAISE EXCEPTION 'Il cliente non può scrivere la nota dell''officina.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_proteggi_appuntamenti_cliente ON public.appuntamenti;
CREATE TRIGGER trg_proteggi_appuntamenti_cliente BEFORE UPDATE ON public.appuntamenti
  FOR EACH ROW EXECUTE FUNCTION public.proteggi_appuntamenti_cliente();

-- Il cliente può solo accettare o rifiutare il preventivo.
CREATE OR REPLACE FUNCTION public.proteggi_preventivi_cliente()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated')
     OR public.appuntamento_della_mia_officina(OLD.appuntamento_id)
     OR public.sono_admin() THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'stato') IS DISTINCT FROM (to_jsonb(OLD) - 'stato')
     OR NEW.stato NOT IN ('accettato', 'rifiutato') THEN
    RAISE EXCEPTION 'Il cliente può solo accettare o rifiutare il preventivo.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_proteggi_preventivi_cliente ON public.preventivi;
CREATE TRIGGER trg_proteggi_preventivi_cliente BEFORE UPDATE ON public.preventivi
  FOR EACH ROW EXECUTE FUNCTION public.proteggi_preventivi_cliente();

-- Notifica al titolare per una nuova richiesta di adesione allo staff.
-- Prima la inviava l'app di chi si iscriveva (policy aperta ad anon su
-- notifiche); ora la crea il database.
CREATE OR REPLACE FUNCTION public.notifica_richiesta_staff()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.attivo = false THEN
    INSERT INTO notifiche (officina_id, utente_id, tipo, titolo, messaggio)
    SELECT NEW.officina_id, u.id, 'staff', 'Nuova richiesta staff',
           coalesce(NEW.nome, 'Un nuovo collega') || ' vuole iscriversi come '
             || coalesce(NEW.ruolo, 'dipendente') || '. Approvala in Impostazioni → Team.'
    FROM utenti u
    WHERE u.officina_id = NEW.officina_id AND u.ruolo = 'titolare' AND u.attivo = true;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_notifica_richiesta_staff ON public.utenti;
CREATE TRIGGER trg_notifica_richiesta_staff AFTER INSERT ON public.utenti
  FOR EACH ROW EXECUTE FUNCTION public.notifica_richiesta_staff();

NOTIFY pgrst, 'reload schema';
