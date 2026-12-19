// supabase/functions/stripe-checkout/index.ts
// Deno Edge Function — Crea una sessione Stripe Checkout, cambia piano o
// disdice l'abbonamento dell'officina dell'utente collegato.
// POST { priceId, officinaId } => { sessionUrl }
// POST { action: 'cancel' } => { ok: true }
//
// Richiede il token dell'utente (supabase.functions.invoke lo manda da
// solo): l'officina, l'email e l'abbonamento si leggono dal database,
// mai dal corpo della richiesta, cosi' nessuno puo' agire su un'altra
// officina.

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

// Solo i 4 prezzi mensili ufficiali sono acquistabili (stessi secret del
// webhook). Il prezzo Lancio (29 €) solo per le officine nate in Lancio.
const PREZZI_DEFAULT: Record<string, string> = {
  LANCIO: 'price_1UmicdLlqO1sUHAnQOrgvjXx',
  BASE: 'price_1UmidbLlqO1sUHAnNM1cT8g4',
  INTERMEDIO: 'price_1UmieLLlqO1sUHAnKQpXaDBV',
  PREMIUM: 'price_1UmietLlqO1sUHAnX3Mstwm2',
};
const prezzo = (piano: string) =>
  Deno.env.get(`STRIPE_PRICE_${piano}`) || PREZZI_DEFAULT[piano] || '';
const PREZZO_LANCIO = prezzo('LANCIO');
const PREZZI_VALIDI = new Set(
  ['LANCIO', 'BASE', 'INTERMEDIO', 'PREMIUM']
    .map((p) => prezzo(p))
    .filter((id) => id !== ''),
);

// Stripe accetta una fine prova solo se è almeno 2 giorni nel futuro.
const MIN_PROVA_MS = 49 * 3600 * 1000;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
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

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // --- Utente collegato ---
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: userData } = token
      ? await supabase.auth.getUser(token)
      : { data: { user: null } };
    const user = userData?.user;
    if (!user?.email) {
      return jsonResponse({ error: 'Accesso richiesto. Effettua di nuovo il login.' }, 401);
    }

    const body = await req.json().catch(() => ({}));

    const { data: righeUtente } = await supabase
      .from('utenti')
      .select('officina_id')
      // Solo il titolare attivo gestisce pagamenti e abbonamento.
      .eq('attivo', true)
      .eq('ruolo', 'titolare')
      .eq('email', user.email);
    const officineUtente = (righeUtente ?? []).map((r: { officina_id: string }) => r.officina_id);
    const officinaId: string | undefined = body.officinaId && officineUtente.includes(body.officinaId)
      ? body.officinaId
      : officineUtente.length === 1
      ? officineUtente[0]
      : undefined;
    if (!officinaId) {
      return jsonResponse({ error: 'Solo il titolare dell\'officina può gestire l\'abbonamento.' }, 403);
    }

    const { data: abbo } = await supabase
      .from('abbonamenti')
      .select('piano, stato, data_fine, stripe_customer_id, stripe_subscription_id')
      .eq('officina_id', officinaId)
      .order('data_inizio', { ascending: false })
      .limit(1)
      .maybeSingle();

    const stripe = new Stripe(STRIPE_SECRET_KEY, {
      apiVersion: '2023-10-16',
      httpClient: Stripe.createFetchHttpClient(),
    });

    // Abbonamento Stripe ancora in corso, se c'è.
    let subAttiva: Stripe.Subscription | null = null;
    if (abbo?.stripe_subscription_id) {
      try {
        const sub = await stripe.subscriptions.retrieve(abbo.stripe_subscription_id);
        if (['active', 'trialing', 'past_due'].includes(sub.status)) subAttiva = sub;
      } catch (_) {
        subAttiva = null;
      }
    }

    // --- Disdetta (a fine periodo) ---
    if (body.action === 'cancel') {
      if (!subAttiva) {
        return jsonResponse({ error: 'Nessun abbonamento attivo da disdire.' }, 400);
      }
      await stripe.subscriptions.update(subAttiva.id, { cancel_at_period_end: true });
      return jsonResponse({ ok: true });
    }

    // --- Scelta piano ---
    const { priceId } = body;
    if (!priceId || !PREZZI_VALIDI.has(priceId)) {
      return jsonResponse({ error: 'Piano non valido.' }, 400);
    }
    if (priceId === PREZZO_LANCIO && abbo?.piano !== 'lancio') {
      return jsonResponse(
        { error: 'Il piano Lancio è riservato alle prime 20 officine.' },
        403,
      );
    }

    // Già abbonata: si cambia il prezzo dell'abbonamento esistente (con
    // conguaglio), invece di aprirne un secondo e far pagare due volte.
    if (subAttiva) {
      const item = subAttiva.items.data[0];
      if (item?.price?.id !== priceId) {
        await stripe.subscriptions.update(subAttiva.id, {
          items: [{ id: item.id, price: priceId }],
          proration_behavior: 'create_prorations',
          cancel_at_period_end: false,
        });
      }
      return jsonResponse({ sessionUrl: `${SITE_URL}/app/abbonamento?success=true` });
    }

    // In prova: la carta si inserisce ora, il primo addebito arriva a fine prova.
    const fineProva = abbo?.stato === 'trial' && abbo.data_fine
      ? new Date(abbo.data_fine).getTime()
      : 0;
    const trialEnd = fineProva - Date.now() > MIN_PROVA_MS
      ? Math.floor(fineProva / 1000)
      : undefined;

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      // Nessun elenco fisso: Stripe mostra i metodi attivi nella dashboard
      // (carta, Apple Pay, Link...). PayPal non è attivo sul conto e
      // forzarlo faceva fallire ogni pagamento.
      ...(abbo?.stripe_customer_id
        ? { customer: abbo.stripe_customer_id }
        : { customer_email: user.email }),
      line_items: [{ price: priceId, quantity: 1 }],
      locale: 'it',
      billing_address_collection: 'required',
      tax_id_collection: { enabled: true },
      ...(abbo?.stripe_customer_id
        ? { customer_update: { name: 'auto', address: 'auto' } }
        : {}),
      success_url: `${SITE_URL}/app/abbonamento?session_id={CHECKOUT_SESSION_ID}&success=true`,
      cancel_url: `${SITE_URL}/app/abbonamento?canceled=true`,
      client_reference_id: officinaId,
      metadata: { officina_id: officinaId },
      subscription_data: {
        metadata: { officina_id: officinaId },
        ...(trialEnd ? { trial_end: trialEnd } : {}),
      },
    });

    return jsonResponse({ sessionUrl: session.url });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Errore sconosciuto del server.';
    console.error('[stripe-checkout]', message);
    return jsonResponse(
      { error: `Errore nella creazione del pagamento: ${message}` },
      500,
    );
  }
});
