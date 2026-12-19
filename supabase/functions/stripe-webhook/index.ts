// supabase/functions/stripe-webhook/index.ts
// Deno Edge Function — Handles Stripe webhook events
// Events: checkout.session.completed, customer.subscription.updated,
//         customer.subscription.deleted, invoice.payment_succeeded, invoice.payment_failed

import Stripe from 'https://esm.sh/stripe@14.14.0?target=deno';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3?target=deno';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, stripe-signature',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const STRIPE_WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Map Stripe subscription status to our Italian status
function mapStato(stripeStatus: string): string {
  switch (stripeStatus) {
    case 'active':
    case 'trialing':
      return 'attivo';
    case 'past_due':
    case 'unpaid':
      return 'scaduto';
    case 'canceled':
    case 'incomplete_expired':
      return 'scaduto';
    default:
      return 'attivo';
  }
}

// Map Stripe interval to plan period label
function mapPeriodo(interval: string): string {
  return interval === 'year' ? 'annuale' : 'mensile';
}

// Le versioni API di Stripe più recenti (2025+) hanno spostato alcuni campi:
// le date del periodo stanno sull'elemento dell'abbonamento e l'ID
// abbonamento della fattura sta in parent.subscription_details. Il webhook
// creato dalla dashboard usa la versione del conto, quindi si leggono
// entrambe le forme.
function periodo(sub: any): { inizio: string; fine: string } {
  const item = sub?.items?.data?.[0] ?? {};
  const start = sub?.current_period_start ?? item.current_period_start ?? Math.floor(Date.now() / 1000);
  const end = sub?.current_period_end ?? item.current_period_end ?? start + 31 * 24 * 3600;
  return {
    inizio: new Date(start * 1000).toISOString(),
    fine: new Date(end * 1000).toISOString(),
  };
}

function subscriptionIdDaFattura(invoice: any): string {
  const sub =
    invoice?.subscription ??
    invoice?.parent?.subscription_details?.subscription ??
    invoice?.lines?.data?.[0]?.parent?.subscription_item_details?.subscription ??
    '';
  return typeof sub === 'string' ? sub : sub?.id ?? '';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    if (!STRIPE_SECRET_KEY) {
      return jsonResponse({ error: 'Configurazione Stripe mancante (STRIPE_SECRET_KEY).' }, 500);
    }

    const stripe = new Stripe(STRIPE_SECRET_KEY, {
      apiVersion: '2023-10-16',
      httpClient: Stripe.createFetchHttpClient(),
    });

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const body = await req.text();
    const signature = req.headers.get('stripe-signature');

    // 1) Verifica della firma, se la chiave del webhook e' configurata.
    // 2) Altrimenti (chiave assente o non aggiornata) si richiede l'evento
    //    direttamente a Stripe con la chiave segreta: un evento inventato
    //    non esiste sul conto e viene scartato, quindi resta sicuro.
    let event: Stripe.Event | null = null;
    if (STRIPE_WEBHOOK_SECRET && signature) {
      try {
        // In Deno la verifica deve essere asincrona (Web Crypto).
        event = await stripe.webhooks.constructEventAsync(
          body,
          signature,
          STRIPE_WEBHOOK_SECRET,
          undefined,
          Stripe.createSubtleCryptoProvider(),
        );
      } catch (err) {
        console.warn('[stripe-webhook] Firma non verificata, controllo l\'evento su Stripe:', err instanceof Error ? err.message : err);
      }
    }
    if (!event) {
      let eventId = '';
      try {
        const parsed = JSON.parse(body);
        eventId = typeof parsed?.id === 'string' ? parsed.id : '';
      } catch {
        // corpo non JSON
      }
      if (!/^evt_[A-Za-z0-9]+$/.test(eventId)) {
        return jsonResponse({ error: 'Evento non valido.' }, 400);
      }
      try {
        event = await stripe.events.retrieve(eventId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const chiave = /api key|authenticat/i.test(msg);
        console.error('[stripe-webhook] Evento non recuperabile:', msg);
        return jsonResponse(
          { error: chiave ? 'Chiave Stripe non valida.' : 'Evento non trovato su Stripe.' },
          chiave ? 500 : 400,
        );
      }
    }

    console.log(`[stripe-webhook] Evento ricevuto: ${event.type}`);

    // -----------------------------------------------------------------------
    // checkout.session.completed
    // -----------------------------------------------------------------------
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const officinaId = session.metadata?.officina_id;
      const customerId = session.customer as string;
      const subscriptionId = session.subscription as string;

      if (!officinaId) {
        console.error('[stripe-webhook] officina_id mancante nei metadata.');
        return jsonResponse({ received: true });
      }

      // Retrieve subscription details for dates and plan info
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const priceId = subscription.items.data[0]?.price?.id ?? '';
      const piano = derivePianoFromPriceId(priceId);

      // Upsert abbonamento
      const { error: upsertError } = await supabase
        .from('abbonamenti')
        .upsert(
          {
            officina_id: officinaId,
            piano,
            stato: mapStato(subscription.status),
            data_inizio: periodo(subscription).inizio,
            data_fine: periodo(subscription).fine,
            stripe_customer_id: customerId,
            stripe_subscription_id: subscriptionId,
          },
          { onConflict: 'officina_id' },
        );

      if (upsertError) {
        console.error('[stripe-webhook] Errore upsert abbonamento:', upsertError);
      }

      // Update officina piano field
      await supabase
        .from('officine')
        .update({ piano })
        .eq('id', officinaId);
    }

    // -----------------------------------------------------------------------
    // customer.subscription.updated
    // -----------------------------------------------------------------------
    if (event.type === 'customer.subscription.updated') {
      const subscription = event.data.object as Stripe.Subscription;
      const officinaId = subscription.metadata?.officina_id;

      if (!officinaId) {
        console.error('[stripe-webhook] officina_id mancante nei metadata della sottoscrizione.');
        return jsonResponse({ received: true });
      }

      const priceId = subscription.items.data[0]?.price?.id ?? '';
      const piano = derivePianoFromPriceId(priceId);
      const stato = mapStato(subscription.status);

      const { error } = await supabase
        .from('abbonamenti')
        .update({
          piano,
          stato,
          data_inizio: periodo(subscription).inizio,
          data_fine: periodo(subscription).fine,
        })
        .eq('officina_id', officinaId);

      if (error) {
        console.error('[stripe-webhook] Errore aggiornamento abbonamento:', error);
      }

      // Sync piano on officine table
      await supabase.from('officine').update({ piano }).eq('id', officinaId);
    }

    // -----------------------------------------------------------------------
    // customer.subscription.deleted
    // -----------------------------------------------------------------------
    if (event.type === 'customer.subscription.deleted') {
      const subscription = event.data.object as Stripe.Subscription;
      const officinaId = subscription.metadata?.officina_id;

      if (officinaId) {
        await supabase
          .from('abbonamenti')
          .update({ stato: 'scaduto' })
          .eq('officina_id', officinaId);

        await supabase
          .from('officine')
          .update({ piano: 'base' })
          .eq('id', officinaId);
      }
    }

    // -----------------------------------------------------------------------
    // invoice.payment_succeeded
    // -----------------------------------------------------------------------
    if (event.type === 'invoice.payment_succeeded') {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = subscriptionIdDaFattura(invoice);

      // La fattura da 0 € dell'inizio prova non è un pagamento.
      if (subscriptionId && (invoice.amount_paid ?? 0) > 0) {
        const subscription =
          await stripe.subscriptions.retrieve(subscriptionId);
        const officinaId = subscription.metadata?.officina_id;

        if (officinaId) {
          await supabase.from('pagamenti').insert({
            officina_id: officinaId,
            data: new Date((invoice.created ?? 0) * 1000).toISOString(),
            descrizione: `Pagamento abbonamento ${mapPeriodo(
              subscription.items.data[0]?.price?.recurring?.interval ?? 'month',
            )}`,
            importo: (invoice.amount_paid ?? 0) / 100,
            stato: 'completato',
          });
        }
      }
    }

    // -----------------------------------------------------------------------
    // invoice.payment_failed
    // -----------------------------------------------------------------------
    if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = subscriptionIdDaFattura(invoice);

      if (subscriptionId) {
        const subscription =
          await stripe.subscriptions.retrieve(subscriptionId);
        const officinaId = subscription.metadata?.officina_id;

        if (officinaId) {
          await supabase.from('pagamenti').insert({
            officina_id: officinaId,
            data: new Date((invoice.created ?? 0) * 1000).toISOString(),
            descrizione: `Pagamento fallito — abbonamento ${mapPeriodo(
              subscription.items.data[0]?.price?.recurring?.interval ?? 'month',
            )}`,
            importo: (invoice.amount_due ?? 0) / 100,
            stato: 'fallito',
          });

          // Mark subscription as scaduto if past_due
          if (subscription.status === 'past_due') {
            await supabase
              .from('abbonamenti')
              .update({ stato: 'scaduto' })
              .eq('officina_id', officinaId);
          }
        }
      }
    }

    return jsonResponse({ received: true });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Errore sconosciuto.';
    console.error('[stripe-webhook] Errore:', message);
    return jsonResponse({ error: `Errore webhook: ${message}` }, 500);
  }
});

// ---------------------------------------------------------------------------
// Derive plan name from Stripe price ID.
//
// Gli ID prezzo di Stripe non contengono il nome del piano, quindi serve
// una mappa esplicita. Gli ID dei 4 prezzi mensili (Lancio 29 €, Base 39 €,
// Intermedio 69 €, Premium 99 €) sono qui sotto e devono restare uguali a
// STRIPE_PRICES in src/lib/stripe.ts; un secret STRIPE_PRICE_<PIANO> li
// sovrascrive.
// ---------------------------------------------------------------------------
const PREZZI_DEFAULT: Record<string, string> = {
  LANCIO: 'price_1UmicdLlqO1sUHAnQOrgvjXx',
  BASE: 'price_1UmidbLlqO1sUHAnNM1cT8g4',
  INTERMEDIO: 'price_1UmieLLlqO1sUHAnKQpXaDBV',
  PREMIUM: 'price_1UmietLlqO1sUHAnX3Mstwm2',
};
const prezzo = (piano: string) =>
  Deno.env.get(`STRIPE_PRICE_${piano}`) || PREZZI_DEFAULT[piano] || '';
const PREZZO_A_PIANO: Record<string, string> = Object.fromEntries(
  (['lancio', 'base', 'intermedio', 'premium'] as const)
    .map((piano) => [prezzo(piano.toUpperCase()), piano])
    .filter(([priceId]) => priceId !== ''),
);

function derivePianoFromPriceId(priceId: string): string {
  return PREZZO_A_PIANO[priceId] ?? 'base';
}
