-- ============================================================================
-- 051 – Promozione "Porta 3 officine"
--
-- Ogni officina ha un codice invito. Chi si registra con quel codice
-- risulta "invitata da" quell'officina.
-- Premio: un'officina del piano Lancio che, entro 3 mesi dalla propria
-- iscrizione, porta almeno 3 officine che diventano PAGANTI, ottiene il
-- prezzo di 29 € bloccato a vita (officine.prezzo_bloccato_vita_il).
-- "Pagante" = abbonamento attivo oppure almeno un pagamento riuscito:
-- le iscrizioni in prova da sole non contano.
-- Il premio si calcola da solo quando cambia un abbonamento o arriva un
-- pagamento; i campi della promozione li modifica solo l'admin.
--
-- Idempotente: si può rieseguire.
-- ============================================================================

ALTER TABLE public.officine ADD COLUMN IF NOT EXISTS codice_invito text;
ALTER TABLE public.officine ADD COLUMN IF NOT EXISTS codice_invito_usato text;
ALTER TABLE public.officine ADD COLUMN IF NOT EXISTS invitata_da uuid;
ALTER TABLE public.officine ADD COLUMN IF NOT EXISTS prezzo_bloccato_vita_il timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'officine_invitata_da_fkey') THEN
    ALTER TABLE public.officine
      ADD CONSTRAINT officine_invitata_da_fkey
      FOREIGN KEY (invitata_da) REFERENCES public.officine(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS officine_codice_invito_unico ON public.officine (codice_invito);
CREATE INDEX IF NOT EXISTS officine_invitata_da_idx ON public.officine (invitata_da);

-- Codice leggibile: prime lettere del nome + 4 caratteri, es. GARA-7K2P.
-- Senza 0/O/1/I per non confondersi quando lo si detta a voce.
CREATE OR REPLACE FUNCTION public.genera_codice_invito(p_nome text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  prefisso text := upper(left(regexp_replace(coalesce(p_nome, ''), '[^A-Za-z]', '', 'g'), 4));
  alfabeto text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  codice   text;
BEGIN
  IF length(prefisso) < 2 THEN prefisso := 'OFF'; END IF;
  LOOP
    codice := prefisso || '-';
    FOR i IN 1..4 LOOP
      codice := codice || substr(alfabeto, 1 + floor(random() * length(alfabeto))::int, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM officine WHERE codice_invito = codice);
  END LOOP;
  RETURN codice;
END $$;

-- Codici per le officine già iscritte (una alla volta: niente collisioni).
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id, nome FROM officine WHERE codice_invito IS NULL LOOP
    UPDATE officine SET codice_invito = public.genera_codice_invito(r.nome) WHERE id = r.id;
  END LOOP;
END $$;

-- Officina a cui appartiene un codice invito (NULL se non esiste).
-- Serve anche alla pagina di registrazione per dire se il codice è giusto.
CREATE OR REPLACE FUNCTION public.officina_da_codice_invito(p_codice text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM officine
  WHERE codice_invito = upper(trim(p_codice)) AND archiviata IS NOT TRUE
  LIMIT 1;
$$;

-- Nuova officina: il codice lo genera il database; "invitata da" si ricava
-- solo dal codice usato (non lo si può scrivere a mano).
-- SECURITY INVOKER: serve sapere se chiama l'app (anon/authenticated).
CREATE OR REPLACE FUNCTION public.officine_invito_nuova()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF NEW.codice_invito IS NULL OR current_user IN ('anon', 'authenticated') THEN
    NEW.codice_invito := public.genera_codice_invito(NEW.nome);
  END IF;
  IF current_user IN ('anon', 'authenticated') THEN
    NEW.invitata_da := NULL;
    NEW.prezzo_bloccato_vita_il := NULL;
  END IF;
  IF nullif(trim(coalesce(NEW.codice_invito_usato, '')), '') IS NOT NULL THEN
    NEW.codice_invito_usato := upper(trim(NEW.codice_invito_usato));
    NEW.invitata_da := public.officina_da_codice_invito(NEW.codice_invito_usato);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_officine_invito_nuova ON public.officine;
CREATE TRIGGER trg_officine_invito_nuova BEFORE INSERT ON public.officine
  FOR EACH ROW EXECUTE FUNCTION public.officine_invito_nuova();

-- I campi della promozione si aggiungono a quelli che modifica solo l'admin.
CREATE OR REPLACE FUNCTION public.proteggi_officine()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.sono_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.piano IS DISTINCT FROM OLD.piano
     OR NEW.archiviata IS DISTINCT FROM OLD.archiviata
     OR NEW.note_admin IS DISTINCT FROM OLD.note_admin
     OR NEW.codice_invito IS DISTINCT FROM OLD.codice_invito
     OR NEW.codice_invito_usato IS DISTINCT FROM OLD.codice_invito_usato
     OR NEW.invitata_da IS DISTINCT FROM OLD.invitata_da
     OR NEW.prezzo_bloccato_vita_il IS DISTINCT FROM OLD.prezzo_bloccato_vita_il THEN
    RAISE EXCEPTION 'Piano, archiviazione, note admin e dati della promozione li modifica solo l''amministratore.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_proteggi_officine ON public.officine;
CREATE TRIGGER trg_proteggi_officine BEFORE UPDATE ON public.officine
  FOR EACH ROW EXECUTE FUNCTION public.proteggi_officine();

CREATE OR REPLACE FUNCTION public.officina_pagante(p_officina_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM abbonamenti WHERE officina_id = p_officina_id AND stato = 'attivo')
      OR EXISTS (SELECT 1 FROM pagamenti WHERE officina_id = p_officina_id AND stato = 'completato');
$$;

-- Officine invitate che contano per il premio: iscritte entro 3 mesi
-- dall'iscrizione di chi ha invitato, non archiviate, paganti.
CREATE OR REPLACE FUNCTION public.inviti_validi(p_officina_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int
  FROM officine i JOIN officine o ON o.id = i.invitata_da
  WHERE i.invitata_da = p_officina_id
    AND i.archiviata IS NOT TRUE
    AND i.created_at <= o.created_at + interval '3 months'
    AND public.officina_pagante(i.id);
$$;

CREATE OR REPLACE FUNCTION public.verifica_premio_inviti(p_officina_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_officina_id IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM officine WHERE id = p_officina_id AND prezzo_bloccato_vita_il IS NULL AND archiviata IS NOT TRUE
  ) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM abbonamenti WHERE officina_id = p_officina_id AND piano = 'lancio') THEN
    RETURN;
  END IF;
  IF public.inviti_validi(p_officina_id) < 3 THEN RETURN; END IF;

  UPDATE officine SET prezzo_bloccato_vita_il = now() WHERE id = p_officina_id;
  INSERT INTO notifiche (officina_id, utente_id, tipo, titolo, messaggio)
  SELECT p_officina_id, u.id, 'promo', '🏆 Prezzo bloccato a vita!',
         'Hai portato 3 officine su OfficinAI: il tuo abbonamento resta a 29 € al mese per sempre. Grazie!'
  FROM utenti u WHERE u.officina_id = p_officina_id AND u.ruolo = 'titolare' AND u.attivo = true;
END $$;

CREATE OR REPLACE FUNCTION public.premio_inviti_da_pagamento()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.verifica_premio_inviti((SELECT invitata_da FROM officine WHERE id = NEW.officina_id));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_premio_inviti_abbonamenti ON public.abbonamenti;
CREATE TRIGGER trg_premio_inviti_abbonamenti AFTER INSERT OR UPDATE OF stato ON public.abbonamenti
  FOR EACH ROW EXECUTE FUNCTION public.premio_inviti_da_pagamento();
DROP TRIGGER IF EXISTS trg_premio_inviti_pagamenti ON public.pagamenti;
CREATE TRIGGER trg_premio_inviti_pagamenti AFTER INSERT OR UPDATE OF stato ON public.pagamenti
  FOR EACH ROW EXECUTE FUNCTION public.premio_inviti_da_pagamento();

-- Avviso a chi ha invitato quando una nuova officina usa il suo codice.
CREATE OR REPLACE FUNCTION public.notifica_nuovo_invitato()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.invitata_da IS NOT NULL THEN
    INSERT INTO notifiche (officina_id, utente_id, tipo, titolo, messaggio)
    SELECT NEW.invitata_da, u.id, 'promo', '🎉 Nuova officina dal tuo invito',
           coalesce(NEW.nome, 'Un''officina') || ' si è iscritta con il tuo codice. Conta per il premio quando attiva l''abbonamento.'
    FROM utenti u WHERE u.officina_id = NEW.invitata_da AND u.ruolo = 'titolare' AND u.attivo = true;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_notifica_nuovo_invitato ON public.officine;
CREATE TRIGGER trg_notifica_nuovo_invitato AFTER INSERT ON public.officine
  FOR EACH ROW EXECUTE FUNCTION public.notifica_nuovo_invitato();

-- Riepilogo per la pagina dell'officina (solo staff attivo).
CREATE OR REPLACE FUNCTION public.mio_programma_inviti()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'codice', o.codice_invito,
    'lancio', EXISTS (SELECT 1 FROM abbonamenti a WHERE a.officina_id = o.id AND a.piano = 'lancio'),
    'scadenza', o.created_at + interval '3 months',
    'premio_il', o.prezzo_bloccato_vita_il,
    'validi', public.inviti_validi(o.id),
    'invitate', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'nome', i.nome,
               'pagante', public.officina_pagante(i.id),
               'nei_termini', i.created_at <= o.created_at + interval '3 months'
             ) ORDER BY i.created_at)
      FROM officine i WHERE i.invitata_da = o.id AND i.archiviata IS NOT TRUE
    ), '[]'::jsonb)
  )
  FROM officine o
  WHERE o.id = (SELECT public.mia_officina_id() LIMIT 1);
$$;

REVOKE ALL ON FUNCTION public.mio_programma_inviti() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.mio_programma_inviti() TO authenticated;
REVOKE ALL ON FUNCTION public.verifica_premio_inviti(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.genera_codice_invito(text), public.officina_da_codice_invito(text)
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
