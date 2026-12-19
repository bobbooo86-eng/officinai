-- ============================================================================
-- Test automatico di isolamento tra officine e di permessi per ruolo.
--
-- Crea due officine finte (A e B) con titolare, operaio e cliente, prova
-- cosa vede e cosa può modificare ciascuno, poi annulla tutto (ROLLBACK):
-- nessun dato reale viene toccato. Se un controllo fallisce, l'ultimo
-- blocco solleva un errore con l'elenco dei casi sbagliati e il workflow
-- delle migrazioni diventa rosso.
-- ============================================================================
begin;

create temp table r(test text, atteso text, esito text);
grant all on r to anon, authenticated;

-- Dati finti
insert into officine(id, nome, piano) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'TEST Officina A', 'trial'),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'TEST Officina B', 'trial');
insert into utenti(officina_id, nome, email, ruolo, attivo) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'Tit A', 'tit.a@test.invalid', 'titolare', true),
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'Op A', 'op.a@test.invalid', 'operaio', true),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'Tit B', 'tit.b@test.invalid', 'titolare', true);
insert into clienti(id, officina_id, nome, email) values
  ('aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'Cli A', 'cli.a@test.invalid'),
  ('bbbbbbbb-0000-0000-0000-0000000000c2', 'bbbbbbbb-0000-0000-0000-00000000000b', 'Cli B', 'cli.b@test.invalid');
insert into appuntamenti(id, officina_id, cliente_id, data_ora, stato) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000c1', now(), 'prenotato'),
  ('bbbbbbbb-0000-0000-0000-0000000000a2', 'bbbbbbbb-0000-0000-0000-00000000000b', 'bbbbbbbb-0000-0000-0000-0000000000c2', now(), 'prenotato');
insert into movimenti(officina_id, tipo, importo) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'incasso_extra', 10),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'incasso_extra', 20);
insert into preventivi(id, appuntamento_id, stato, totale, righe) values
  ('aaaaaaaa-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'inviato', 100,
   '[{"tipo":"manodopera","desc":"Tagliando","qta":1,"prezzo":60},{"tipo":"ricambio","desc":"Filtro olio","qta":1,"prezzo":15}]');

-- Anonimo
set local role anon;
insert into r select 'anon legge officine', '0', count(*)::text from officine;
insert into r select 'anon legge clienti', '0', count(*)::text from clienti;
insert into r select 'anon legge movimenti', '0', count(*)::text from movimenti;
reset role;

-- Titolare A
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"tit.a@test.invalid","role":"authenticated"}', true);
insert into r select 'titolare A vede i suoi clienti', '1', count(*)::text from clienti where officina_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
insert into r select 'titolare A vede clienti di B', '0', count(*)::text from clienti where officina_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
insert into r select 'titolare A vede appuntamenti di B', '0', count(*)::text from appuntamenti where officina_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
insert into r select 'titolare A vede movimenti di B', '0', count(*)::text from movimenti where officina_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
insert into r select 'titolare A vede officina B', '0', count(*)::text from officine where id = 'bbbbbbbb-0000-0000-0000-00000000000b';
insert into r select 'titolare A vede utenti di B', '0', count(*)::text from utenti where officina_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
with u as (update clienti set nome = 'hack' where officina_id = 'bbbbbbbb-0000-0000-0000-00000000000b' returning 1)
insert into r select 'titolare A modifica clienti di B', '0', count(*)::text from u;
do $$ begin
  insert into clienti(officina_id, nome) values ('bbbbbbbb-0000-0000-0000-00000000000b', 'intruso');
  insert into r values ('titolare A crea clienti in B', 'BLOCCATO', 'PASSATO');
exception when others then insert into r values ('titolare A crea clienti in B', 'BLOCCATO', 'BLOCCATO'); end $$;
do $$ begin
  update utenti set is_admin = true where email = 'tit.a@test.invalid';
  insert into r values ('titolare A si fa admin', 'BLOCCATO', 'PASSATO');
exception when others then insert into r values ('titolare A si fa admin', 'BLOCCATO', 'BLOCCATO'); end $$;
reset role;

-- Operaio A
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"op.a@test.invalid","role":"authenticated"}', true);
insert into r select 'operaio A vede clienti A', '1', count(*)::text from clienti;
insert into r select 'operaio A vede movimenti (cassa)', '0', count(*)::text from movimenti;
do $$ begin
  update utenti set ruolo = 'titolare' where email = 'op.a@test.invalid';
  insert into r values ('operaio A si fa titolare', 'BLOCCATO', 'PASSATO');
exception when others then insert into r values ('operaio A si fa titolare', 'BLOCCATO', 'BLOCCATO'); end $$;
do $$ begin
  update officine set piano = 'premium' where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  insert into r values ('operaio A cambia piano', 'BLOCCATO', 'PASSATO');
exception when others then insert into r values ('operaio A cambia piano', 'BLOCCATO', 'BLOCCATO'); end $$;
reset role;

-- Cliente A
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"cli.a@test.invalid","role":"authenticated"}', true);
insert into r select 'cliente A vede i suoi appuntamenti', '1', count(*)::text from appuntamenti;
insert into r select 'cliente A vede utenti staff', '0', count(*)::text from utenti;
insert into r select 'cliente A vede movimenti', '0', count(*)::text from movimenti;
do $$ begin
  update preventivi set totale = 1 where id = 'aaaaaaaa-0000-0000-0000-0000000000f1';
  insert into r values ('cliente A cambia il totale del preventivo', 'BLOCCATO', 'PASSATO');
exception when others then insert into r values ('cliente A cambia il totale del preventivo', 'BLOCCATO', 'BLOCCATO'); end $$;
do $$ begin
  update preventivi set stato = 'accettato' where id = 'aaaaaaaa-0000-0000-0000-0000000000f1';
  insert into r values ('cliente A accetta il preventivo', 'OK', case when found then 'OK' else '0 righe' end);
exception when others then insert into r values ('cliente A accetta il preventivo', 'OK', 'ERRORE ' || sqlerrm); end $$;
reset role;

-- Converti in lavoro (dopo che il cliente ha accettato)
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"tit.b@test.invalid","role":"authenticated"}', true);
do $$ begin
  perform converti_preventivo_in_lavoro('aaaaaaaa-0000-0000-0000-0000000000f1');
  insert into r values ('titolare B converte preventivo di A', 'BLOCCATO', 'PASSATO');
exception when others then insert into r values ('titolare B converte preventivo di A', 'BLOCCATO', 'BLOCCATO'); end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"tit.a@test.invalid","role":"authenticated"}', true);
do $$ declare f1 uuid; f2 uuid; begin
  f1 := converti_preventivo_in_lavoro('aaaaaaaa-0000-0000-0000-0000000000f1');
  f2 := converti_preventivo_in_lavoro('aaaaaaaa-0000-0000-0000-0000000000f1');
  insert into r values ('converti due volte: stessa scheda', 'OK', case when f1 = f2 then 'OK' else 'DOPPIONE' end);
exception when others then insert into r values ('converti due volte: stessa scheda', 'OK', 'ERRORE ' || sqlerrm); end $$;
insert into r select 'schede per appuntamento convertito', '1', count(*)::text from foglio_lavoro where appuntamento_id = 'aaaaaaaa-0000-0000-0000-0000000000a1';
insert into r select 'ricambi copiati nella scheda', '1', count(*)::text from ricambi_usati u join foglio_lavoro f on f.id = u.foglio_lavoro_id where f.appuntamento_id = 'aaaaaaaa-0000-0000-0000-0000000000a1';
insert into r select 'appuntamento passato in lavorazione', 'in_lavorazione', stato from appuntamenti where id = 'aaaaaaaa-0000-0000-0000-0000000000a1';
reset role;

-- Promozione "Porta 3 officine"
insert into abbonamenti(officina_id, piano, stato, data_inizio, data_fine)
  values ('aaaaaaaa-0000-0000-0000-00000000000a', 'lancio', 'trial', now(), now() + interval '2 months');
create temp table codice_a as select codice_invito as c from officine where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
grant select on codice_a to anon;
insert into r select 'officina A ha un codice invito', 'true', (c is not null and c like 'TEST-%')::text from codice_a;
-- Registrazione con il codice di A, tentando di falsificare invitata_da e il premio
set local role anon;
insert into officine(id, nome, piano, codice_invito_usato, invitata_da, prezzo_bloccato_vita_il)
  select 'cccccccc-0000-0000-0000-0000000000c1'::uuid, 'TEST Invitata 1', 'trial', lower(c), 'bbbbbbbb-0000-0000-0000-00000000000b'::uuid, now() from codice_a;
insert into officine(id, nome, piano, invitata_da)
  values ('cccccccc-0000-0000-0000-0000000000c9', 'TEST Furbetta', 'trial', 'aaaaaaaa-0000-0000-0000-00000000000a');
reset role;
insert into r select 'invitata collegata ad A dal codice', 'aaaaaaaa-0000-0000-0000-00000000000a', coalesce(invitata_da::text, 'NULL') from officine where id = 'cccccccc-0000-0000-0000-0000000000c1';
insert into r select 'invitata_da scritto a mano ignorato', 'NULL', coalesce(invitata_da::text, 'NULL') from officine where id = 'cccccccc-0000-0000-0000-0000000000c9';
insert into r select 'premio non falsificabile alla registrazione', 'NULL', coalesce(prezzo_bloccato_vita_il::text, 'NULL') from officine where id = 'cccccccc-0000-0000-0000-0000000000c1';
-- Altre due invitate (come farebbe la registrazione)
insert into officine(id, nome, piano, codice_invito_usato)
  select 'cccccccc-0000-0000-0000-0000000000c2'::uuid, 'TEST Invitata 2', 'trial', c from codice_a
  union all select 'cccccccc-0000-0000-0000-0000000000c3'::uuid, 'TEST Invitata 3', 'trial', c from codice_a;
-- Due paganti: premio non ancora
insert into pagamenti(officina_id, importo, stato, descrizione) values
  ('cccccccc-0000-0000-0000-0000000000c1', 29, 'completato', 'test'),
  ('cccccccc-0000-0000-0000-0000000000c2', 39, 'completato', 'test');
insert into r select 'con 2 paganti niente premio', 'NULL', coalesce(prezzo_bloccato_vita_il::text, 'NULL') from officine where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
-- La terza attiva l'abbonamento: premio
insert into abbonamenti(officina_id, piano, stato, data_inizio, data_fine)
  values ('cccccccc-0000-0000-0000-0000000000c3', 'base', 'attivo', now(), now() + interval '1 month');
insert into r select 'con 3 paganti prezzo bloccato a vita', 'true', (prezzo_bloccato_vita_il is not null)::text from officine where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"tit.a@test.invalid","role":"authenticated"}', true);
insert into r select 'riepilogo inviti per A', '3', (mio_programma_inviti()->>'validi') from (select 1) x;
do $$ begin
  update officine set prezzo_bloccato_vita_il = null where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  insert into r values ('titolare modifica il premio', 'BLOCCATO', 'PASSATO');
exception when others then insert into r values ('titolare modifica il premio', 'BLOCCATO', 'BLOCCATO'); end $$;
reset role;

-- Esito
do $$
declare sbagliati text;
begin
  select string_agg(test || ': atteso ' || atteso || ', ottenuto ' || esito, E'\n')
    into sbagliati from r where atteso <> esito;
  if sbagliati is not null then
    raise exception E'Test sicurezza FALLITI:\n%', sbagliati;
  end if;
end $$;

select count(*) || ' controlli di sicurezza superati' as esito from r;
rollback;
