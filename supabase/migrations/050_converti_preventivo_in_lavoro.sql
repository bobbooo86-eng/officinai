-- ============================================================================
-- 050 – "Converti in lavoro": dal preventivo accettato alla scheda di lavoro
--
-- Chiave comune: appuntamento_id (un appuntamento = una scheda di lavoro).
-- Tutto avviene in un'unica funzione, in una sola transazione:
--   - crea la scheda di lavoro dell'appuntamento, o riusa quella esistente;
--   - copia le lavorazioni (manodopera) e i ricambi del preventivo nel
--     testo "lavorazioni da eseguire" che vede l'operaio (senza prezzi);
--   - copia i ricambi in ricambi_usati;
--   - segna il preventivo come convertito (convertito_il, foglio_lavoro_id);
--   - porta l'appuntamento "in lavorazione" se era prenotato/in diagnosi.
-- Niente doppioni: indice unico su foglio_lavoro.appuntamento_id, riga del
-- preventivo bloccata durante la conversione, e una seconda chiamata
-- restituisce semplicemente la scheda già creata.
--
-- Lo stato del preventivo resta 'accettato' (la fattura e il portale
-- cliente si basano su quello).
--
-- Idempotente: si può rieseguire.
-- ============================================================================

ALTER TABLE public.preventivi ADD COLUMN IF NOT EXISTS convertito_il timestamptz;
ALTER TABLE public.preventivi ADD COLUMN IF NOT EXISTS foglio_lavoro_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'preventivi_foglio_lavoro_id_fkey'
  ) THEN
    ALTER TABLE public.preventivi
      ADD CONSTRAINT preventivi_foglio_lavoro_id_fkey
      FOREIGN KEY (foglio_lavoro_id) REFERENCES public.foglio_lavoro(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS foglio_lavoro_appuntamento_unico
  ON public.foglio_lavoro (appuntamento_id);

CREATE OR REPLACE FUNCTION public.converti_preventivo_in_lavoro(p_preventivo_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  prev        preventivi%ROWTYPE;
  app         appuntamenti%ROWTYPE;
  v_foglio    uuid;
  v_tecnico   uuid;
  v_lavori    text;
  v_ricambi   text;
  v_testo     text;
  r           jsonb;
BEGIN
  SELECT * INTO prev FROM preventivi WHERE id = p_preventivo_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Preventivo non trovato.';
  END IF;
  IF NOT public.appuntamento_della_mia_officina(prev.appuntamento_id) THEN
    RAISE EXCEPTION 'Non autorizzato.';
  END IF;

  -- Già convertito: restituisce la scheda esistente, senza rifare nulla.
  IF prev.convertito_il IS NOT NULL AND prev.foglio_lavoro_id IS NOT NULL THEN
    RETURN prev.foglio_lavoro_id;
  END IF;

  IF prev.stato IS DISTINCT FROM 'accettato' THEN
    RAISE EXCEPTION 'Prima segna il preventivo come accettato.';
  END IF;

  SELECT * INTO app FROM appuntamenti WHERE id = prev.appuntamento_id;

  -- Scheda di lavoro: quella dell'appuntamento, se c'è già.
  SELECT id INTO v_foglio FROM foglio_lavoro WHERE appuntamento_id = prev.appuntamento_id;
  IF v_foglio IS NULL THEN
    SELECT id INTO v_tecnico FROM utenti
      WHERE email = auth.jwt()->>'email' AND attivo = true AND officina_id = app.officina_id
      LIMIT 1;
    INSERT INTO foglio_lavoro (appuntamento_id, tecnico_id, inizio, tempo_lavoro_ms, chiuso)
      VALUES (prev.appuntamento_id, v_tecnico, now(), 0, false)
      ON CONFLICT (appuntamento_id) DO NOTHING
      RETURNING id INTO v_foglio;
    IF v_foglio IS NULL THEN
      SELECT id INTO v_foglio FROM foglio_lavoro WHERE appuntamento_id = prev.appuntamento_id;
    END IF;
  END IF;

  -- Testo per l'operaio: lavorazioni e ricambi, senza prezzi.
  SELECT string_agg('• ' || trim(x->>'desc'), E'\n')
    INTO v_lavori
    FROM jsonb_array_elements(coalesce(prev.righe, '[]'::jsonb)) x
    WHERE coalesce(x->>'tipo', 'manodopera') <> 'ricambio' AND trim(coalesce(x->>'desc', '')) <> '';
  SELECT string_agg('• ' || trim(x->>'desc')
           || CASE WHEN coalesce((x->>'qta')::numeric, 1) <> 1
                   THEN ' (x' || trim(to_char((x->>'qta')::numeric, 'FM999990.##')) || ')' ELSE '' END, E'\n')
    INTO v_ricambi
    FROM jsonb_array_elements(coalesce(prev.righe, '[]'::jsonb)) x
    WHERE x->>'tipo' = 'ricambio' AND trim(coalesce(x->>'desc', '')) <> '';

  v_testo := concat_ws(E'\n\n',
    CASE WHEN v_lavori IS NOT NULL THEN 'Lavorazioni (da preventivo):' || E'\n' || v_lavori END,
    CASE WHEN v_ricambi IS NOT NULL THEN 'Ricambi:' || E'\n' || v_ricambi END);

  IF v_testo <> '' THEN
    UPDATE foglio_lavoro
      SET lavorazioni_da_eseguire = concat_ws(E'\n\n', nullif(lavorazioni_da_eseguire, ''), v_testo)
      WHERE id = v_foglio;
  END IF;

  -- Ricambi del preventivo nella scheda.
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(prev.righe, '[]'::jsonb)) LOOP
    IF r->>'tipo' = 'ricambio' AND trim(coalesce(r->>'desc', '')) <> '' THEN
      INSERT INTO ricambi_usati (foglio_lavoro_id, nome, quantita, prezzo, tipo)
        VALUES (v_foglio, trim(r->>'desc'),
                greatest(1, round(coalesce((r->>'qta')::numeric, 1)))::int,
                (r->>'prezzo')::numeric, 'preventivo');
    END IF;
  END LOOP;

  UPDATE preventivi SET convertito_il = now(), foglio_lavoro_id = v_foglio WHERE id = prev.id;

  UPDATE appuntamenti SET stato = 'in_lavorazione'
    WHERE id = prev.appuntamento_id AND stato IN ('prenotato', 'in_diagnosi');

  RETURN v_foglio;
END $$;

REVOKE ALL ON FUNCTION public.converti_preventivo_in_lavoro(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.converti_preventivo_in_lavoro(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
