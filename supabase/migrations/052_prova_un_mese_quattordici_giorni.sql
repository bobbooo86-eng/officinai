-- Prova gratuita: piano Lancio 1 mese (prima 2), piano Base 14 giorni (prima 1 mese).
-- Ricrea solo la policy di inserimento della prova alla registrazione.
DROP POLICY IF EXISTS abbonamenti_registrazione ON public.abbonamenti;
CREATE POLICY abbonamenti_registrazione ON public.abbonamenti FOR INSERT TO anon, authenticated
  WITH CHECK (
    stato = 'trial'
    AND public.officina_appena_creata(officina_id)
    AND (
      (piano = 'lancio' AND public.posti_lancio_rimasti() > 0
        AND data_fine <= now() + interval '1 month 1 day')
      OR (piano = 'base' AND data_fine <= now() + interval '15 days')
    )
  );
