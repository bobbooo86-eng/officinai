// supabase/functions/notify-registration/index.ts
// Sends a notification email to info@myofficinai.it when someone registers

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

import { inviaEmail } from '../_shared/posta.ts';

const NOTIFY_TO = 'info@myofficinai.it';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // Chiamata pubblica (alla registrazione non c'è ancora un login):
    // si accettano solo testi brevi, per non riempire il registro.
    const raw = await req.json();
    const corto = (v: unknown, n = 120) => (typeof v === 'string' ? v.slice(0, n) : '');
    const tipo = raw.tipo === 'officina' ? 'officina' : raw.tipo === 'staff-join' ? 'staff-join' : 'cliente';
    const nome = corto(raw.nome);
    const email = corto(raw.email);
    const telefono = corto(raw.telefono, 30);
    const officina = corto(raw.officina);
    const citta = corto(raw.citta, 60);
    if (!email.includes('@')) {
      return new Response(JSON.stringify({ error: 'Email non valida' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const subject = tipo === 'officina'
      ? `Nuova officina registrata: ${officina || nome}`
      : `Nuovo cliente registrato: ${nome}`;

    const body = tipo === 'officina'
      ? `Nuova registrazione officina su OfficinAI:\n\nOfficina: ${officina}\nTitolare: ${nome}\nEmail: ${email}\nTelefono: ${telefono}\nCitta: ${citta || 'N/D'}\n\nData: ${new Date().toLocaleString('it-IT')}`
      : `Nuovo cliente registrato su OfficinAI:\n\nNome: ${nome}\nEmail: ${email}\nTelefono: ${telefono}\n\nData: ${new Date().toLocaleString('it-IT')}`;

    const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    // Store notification in contatti_landing table as a log
    if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
      await fetch(`${SUPABASE_URL}/rest/v1/contatti_landing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({
          nome: `[REGISTRAZIONE ${tipo?.toUpperCase()}] ${nome}`,
          email: email,
          telefono: telefono || null,
          messaggio: body,
        }),
      });
    }

    console.log(`[notify-registration] ${subject}\n${body}`);

    // Email a info@myofficinai.it (se la casella Aruba e' configurata).
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const invio = await inviaEmail(NOTIFY_TO, subject, `<pre style="font-family:sans-serif">${esc(body)}</pre>`, body);
    if (!invio.success) console.warn('[notify-registration] Email non inviata:', invio.error);

    return new Response(
      JSON.stringify({ success: true, message: 'Notification sent' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[notify-registration] Error:', err.message);
    return new Response(
      JSON.stringify({ error: err.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
