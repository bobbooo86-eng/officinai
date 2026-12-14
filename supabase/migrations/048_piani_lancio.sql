-- ============================================
-- OfficinAI - Migrazione 048
-- Piani allineati alla homepage: Lancio 29 (prime 20 officine, 2 mesi
-- gratis, prezzo bloccato 12 mesi), Base 39, Intermedio 69, Premium 99.
-- Solo mensili. I vecchi starter/professional/enterprise non esistono
-- piu' (c'era un'unica riga, di un'officina di prova).
-- ============================================

ALTER TABLE abbonamenti DROP CONSTRAINT IF EXISTS abbonamenti_piano_check;

UPDATE abbonamenti SET piano = 'base' WHERE piano = 'starter';
UPDATE abbonamenti SET piano = 'intermedio' WHERE piano = 'professional';
UPDATE abbonamenti SET piano = 'premium' WHERE piano = 'enterprise';

ALTER TABLE abbonamenti ALTER COLUMN piano SET DEFAULT 'base';
ALTER TABLE abbonamenti ADD CONSTRAINT abbonamenti_piano_check
  CHECK (piano IN ('lancio', 'base', 'intermedio', 'premium'));

-- Posti del prezzo di lancio ancora liberi. SECURITY DEFINER perche'
-- la chiamano anche la homepage e la registrazione (ruolo anon), che
-- non possono leggere la tabella abbonamenti: restituisce solo un
-- numero, nessun dato.
CREATE OR REPLACE FUNCTION posti_lancio_rimasti()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT GREATEST(0, 20 - (SELECT count(*) FROM abbonamenti WHERE piano = 'lancio'))::integer;
$$;

GRANT EXECUTE ON FUNCTION posti_lancio_rimasti() TO anon, authenticated;

-- Lo staff legge il proprio abbonamento ma non lo modifica: prima la
-- policy era FOR ALL, e un titolare poteva segnarsi da solo "attivo
-- fino al 2099". Le scritture vere arrivano dal webhook Stripe (service
-- role), dal pannello admin (abbonamenti_admin_write) e dalla
-- registrazione (policy sotto).
DROP POLICY IF EXISTS abbonamenti_staff ON abbonamenti;
CREATE POLICY abbonamenti_staff ON abbonamenti FOR SELECT TO authenticated
  USING (officina_id IN (SELECT mia_officina_id()));

-- Riga di prova creata dalla registrazione (anon, o authenticated se il
-- progetto non chiedesse la conferma email). Vincoli: solo un'officina
-- appena creata (altrimenti chiunque potrebbe creare una prova gia'
-- scaduta per un'officina esistente senza abbonamento, bloccandola),
-- lancio solo finche' ci sono posti, durata della prova non allungabile.
DROP POLICY IF EXISTS abbonamenti_anon_insert ON abbonamenti;
DROP POLICY IF EXISTS abbonamenti_registrazione ON abbonamenti;
CREATE POLICY abbonamenti_registrazione ON abbonamenti FOR INSERT TO anon, authenticated
  WITH CHECK (
    stato = 'trial'
    AND EXISTS (
      SELECT 1 FROM officine o
      WHERE o.id = abbonamenti.officina_id
        AND o.created_at > now() - interval '15 minutes'
    )
    AND (
      (piano = 'lancio' AND posti_lancio_rimasti() > 0
        AND data_fine <= now() + interval '2 months 1 day')
      OR (piano = 'base' AND data_fine <= now() + interval '1 month 1 day')
    )
  );

NOTIFY pgrst, 'reload schema';
