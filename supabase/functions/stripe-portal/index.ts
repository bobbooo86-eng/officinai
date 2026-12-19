// supabase/functions/stripe-portal/index.ts
// Deno Edge Function — Creates a Stripe Customer Portal session
// POST {} => { portalUrl }
// Il cliente Stripe si legge dall'abbonamento dell'officina dell'utente
// collegato, mai dal corpo della richiesta.

import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3?target=deno';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
// Indirizzo fisso del sito: il vecchio secret SITE_URL di aprile poteva puntare altrove.
const SITE_URL = 'https://www.myofficinai.it';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    if (!STRIPE_SECRET_KEY) {
      return jsonResponse(
        { error: 'Chiave Stripe non configurata sul server.' },
        500,
      );
    }

    const stripe = new Stripe(STRIPE_SECRET_KEY, {
      apiVersion: '2023-10-16',
      httpClient: Stripe.createFetchHttpClient(),
    });

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: userData } = token
      ? await supabase.auth.getUser(token)
      : { data: { user: null } };
    const email = userData?.user?.email;
    if (!email) {
      return jsonResponse({ error: 'Accesso richiesto. Effettua di nuovo il login.' }, 401);
    }

    const { data: righeUtente } = await supabase
      .from('utenti')
      .select('officina_id')
      // Solo il titolare attivo gestisce pagamenti e abbonamento.
      .eq('attivo', true)
      .eq('ruolo', 'titolare')
      .eq('email', email);
    const officine = (righeUtente ?? []).map((r: { officina_id: string }) => r.officina_id);
    const { data: abbo } = officine.length
      ? await supabase
          .from('abbonamenti')
          .select('stripe_customer_id')
          .in('officina_id', officine)
          .not('stripe_customer_id', 'is', null)
          .limit(1)
          .maybeSingle()
      : { data: null };
    const customerId = abbo?.stripe_customer_id;

    if (!customerId) {
      return jsonResponse(
        { error: 'Nessun abbonamento Stripe collegato a questa officina.' },
        400,
      );
    }

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${SITE_URL}/app/abbonamento`,
    });

    return jsonResponse({ portalUrl: portalSession.url });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Errore sconosciuto del server.';
    console.error('[stripe-portal]', message);
    return jsonResponse(
      {
        error: `Errore nell'apertura del portale di gestione: ${message}`,
      },
      500,
    );
  }
});
