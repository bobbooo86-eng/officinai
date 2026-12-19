// supabase/functions/send-whatsapp/index.ts
// Deno Edge Function for sending WhatsApp messages via Twilio API
// Deploy: supabase functions deploy send-whatsapp --no-verify-jwt
// Solo staff attivo (o funzioni server): niente invii anonimi a numeri a caso.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';

const TWILIO_ACCOUNT_SID = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
const TWILIO_AUTH_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') ?? '';
const TWILIO_WHATSAPP_FROM = Deno.env.get('TWILIO_WHATSAPP_FROM') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// ── Chi chiama ────────────────────────────────────────────────────────
// Ammessi: le funzioni server (chiave service role, es. promemoria-cron)
// e lo staff ATTIVO di un'officina. Restituisce le officine del chiamante
// (null = chiamata dal server, senza limiti).
type Chiamante = { server: true } | { server: false; email: string; officine: string[] } | null;

async function chiamante(req: Request): Promise<Chiamante> {
  const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
  const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || !SUPABASE_URL || !SERVICE_KEY) return null;
  if (token === SERVICE_KEY) return { server: true };

  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!u.ok) return null;
  const email = (await u.json())?.email as string | undefined;
  if (!email) return null;

  const r = await fetch(
    `${SUPABASE_URL}/rest/v1/utenti?select=officina_id&attivo=eq.true&email=eq.${encodeURIComponent(email)}`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
  );
  const righe = r.ok ? ((await r.json()) as { officina_id: string }[]) : [];
  if (!righe.length) return null;
  return { server: false, email, officine: righe.map((x) => x.officina_id) };
}

async function sendViaTwilio(to: string, body: string): Promise<{ success: boolean; error?: string; sid?: string }> {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_WHATSAPP_FROM) {
    return { success: false, error: 'TWILIO_NOT_CONFIGURED' };
  }

  const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`;
  const credentials = btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`);

  // Normalize phone number
  let normalizedTo = to.replace(/[^0-9+]/g, '');
  if (!normalizedTo.startsWith('+')) {
    // Assume Italian number if no country code
    normalizedTo = normalizedTo.startsWith('39') ? `+${normalizedTo}` : `+39${normalizedTo}`;
  }

  const formData = new URLSearchParams();
  formData.append('From', `whatsapp:${TWILIO_WHATSAPP_FROM}`);
  formData.append('To', `whatsapp:${normalizedTo}`);
  formData.append('Body', body);

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${credentials}`,
    },
    body: formData.toString(),
  });

  if (!res.ok) {
    const errorBody = await res.text();
    return { success: false, error: `Twilio error: ${res.status} - ${errorBody}` };
  }

  const data = await res.json();
  return { success: true, sid: data.sid };
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    if (req.method !== 'POST') {
      return new Response(
        JSON.stringify({ error: 'Metodo non consentito' }),
        { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const chi = await chiamante(req);
    if (!chi) {
      return new Response(
        JSON.stringify({ error: 'Accesso richiesto. Effettua di nuovo il login.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json();
    const { to, message, cliente_id, tipo } = body;
    // L'officina è sempre una di quelle di chi chiama, mai una qualsiasi.
    const officina_id = chi.server
      ? body.officina_id
      : (chi.officine.includes(body.officina_id) ? body.officina_id : chi.officine[0]);

    if (!to || !message) {
      return new Response(
        JSON.stringify({ error: 'Campi "to" e "message" obbligatori' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Try Twilio
    const result = await sendViaTwilio(to, message);

    // Log to database regardless
    const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
      await fetch(`${SUPABASE_URL}/rest/v1/notifiche_wa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          officina_id,
          cliente_id,
          tipo: tipo || 'custom',
          testo: message,
          stato: result.success ? 'inviato' : (result.error === 'TWILIO_NOT_CONFIGURED' ? 'fallback_wa_web' : 'errore'),
          tel_destinatario: to,
        }),
      });
    }

    if (!result.success && result.error === 'TWILIO_NOT_CONFIGURED') {
      // Return fallback indicator so frontend can open wa.me link
      return new Response(
        JSON.stringify({ success: false, fallback: true, error: 'Twilio non configurato — usa WhatsApp Web' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!result.success) {
      return new Response(
        JSON.stringify({ success: false, error: result.error }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, sid: result.sid }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err.message || 'Errore interno' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
