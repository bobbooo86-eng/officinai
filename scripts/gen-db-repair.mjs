// Rigenera src/lib/dbRepairSql.ts dal file di migrazione, cosi' che lo script
// mostrato dall'app resti allineato a quello versionato nel repository.
import { readFileSync, writeFileSync } from 'node:fs';

// Migrazioni correttive incluse nello script mostrato dall'app, in ordine.
// 014 e 015 sono escluse: scritte contro uno schema (001_rls_policies.sql)
// che non corrisponde al database reale di produzione, verificato tramite
// la Management API — RLS disattivata ovunque, nessuna delle funzioni o
// dei trigger che presumevano.
const SOURCES = [
  'supabase/migrations/013_fix_schema_drift.sql',
  'supabase/migrations/016_movimenti_minimale.sql',
  'supabase/migrations/017_impostazioni_email.sql',
  'supabase/migrations/018_veicoli_scadenze.sql',
  'supabase/migrations/019_foglio_lavoro_semplice.sql',
  'supabase/migrations/020_fatture_delete_policy.sql',
  'supabase/migrations/021_clienti_archiviazione.sql',
  'supabase/migrations/022_preventivi_fermo_macchina.sql',
  'supabase/migrations/023_veicoli_foto_libretto.sql',
  'supabase/migrations/024_promemoria_nascosti.sql',
  'supabase/migrations/025_clienti_cascade_eliminazione_definitiva.sql',
  'supabase/migrations/026_movimenti_spese_lavorazione.sql',
  'supabase/migrations/027_movimenti_tipo_check.sql',
  'supabase/migrations/028_movimenti_spesa_affitto.sql',
  'supabase/migrations/029_movimenti_fornitori_ricambi.sql',
  'supabase/migrations/030_officine_saldi_fornitori_ricambi.sql',
  'supabase/migrations/031_acquisti_fornitori_ricambi.sql',
  'supabase/migrations/032_appuntamenti_acconti.sql',
  'supabase/migrations/033_appuntamenti_ricambi_acquistati.sql',
  'supabase/migrations/034_movimenti_lavorazione_in_corso.sql',
  'supabase/migrations/035_movimenti_costo_ricambi.sql',
  'supabase/migrations/036_movimenti_spese_lavorazione_conta.sql',
  'supabase/migrations/037_movimenti_cliente_nome.sql',
  'supabase/migrations/038_promemoria_personali.sql',
  'supabase/migrations/039_officine_lavorazioni_tipiche_custom.sql',
  'supabase/migrations/040_rls_multi_tenant.sql',
  'supabase/migrations/041_rls_utenti_fix_emergenza.sql',
  'supabase/migrations/042_abbonamenti_pagamenti.sql',
  'supabase/migrations/043_pannello_admin.sql',
  'supabase/migrations/044_admin_gestione_officine.sql',
  'supabase/migrations/045_officine_archiviazione.sql',
  'supabase/migrations/046_elimina_officina_definitivamente.sql',
  'supabase/migrations/047_utenti_rls_corretta.sql',
  'supabase/migrations/048_piani_lancio.sql',
  'supabase/migrations/049_sicurezza_multi_tenant.sql',
  'supabase/migrations/050_converti_preventivo_in_lavoro.sql',
  'supabase/migrations/051_promo_porta_tre_officine.sql',
  'supabase/migrations/052_prova_un_mese_quattordici_giorni.sql',
];
const TARGET = 'src/lib/dbRepairSql.ts';

const sql = SOURCES.map((f) => readFileSync(f, 'utf8')).join('\n\n');

const header = `// FILE GENERATO AUTOMATICAMENTE - non modificare a mano.
// Sorgenti: ${SOURCES.join(', ')}
// Rigenera con: npm run gen:db-repair
//
// Contiene lo script SQL di riparazione dello schema, cosi' che l'app possa
// proporlo con un tasto "copia" quando rileva che il database e' disallineato.

export const DB_REPAIR_SQL = `;

writeFileSync(TARGET, header + JSON.stringify(sql) + ';\n');
console.log(`${TARGET} rigenerato (${sql.length} caratteri).`);
