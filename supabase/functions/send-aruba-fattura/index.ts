// Edge Function: send-aruba-fattura
// Invia un XML FatturaPA al servizio Aruba e-Fatturazione.
// In assenza di credenziali ARUBA_USERNAME / ARUBA_PASSWORD, ritorna 'stub'
// (la fattura resta scaricabile manualmente, l'invio automatico va attivato
//  settando le env vars nel pannello Supabase).
//
// Body atteso (JSON):
//   { fattura_id: "uuid", xml: "<?xml ...>" }
//
// Solo lo staff attivo dell'officina a cui appartiene la fattura (o le
// funzioni server con la chiave service role) può usarla.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ARUBA_USERNAME = Deno.env.get("ARUBA_USERNAME");
const ARUBA_PASSWORD = Deno.env.get("ARUBA_PASSWORD");
const ARUBA_BASE_URL = Deno.env.get("ARUBA_BASE_URL") || "https://ws.fatturazioneelettronica.aruba.it";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface Payload {
  fattura_id: string;
  xml: string;
}

const adminHeaders = {
  apikey: SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
};

function risposta(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// true se chi chiama può agire su questa fattura.
async function autorizzato(req: Request, fatturaId: string): Promise<boolean> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  if (token === SUPABASE_SERVICE_ROLE_KEY) return true;

  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!u.ok) return false;
  const email = (await u.json())?.email as string | undefined;
  if (!email) return false;

  const f = await fetch(
    `${SUPABASE_URL}/rest/v1/fatture?select=officina_id&id=eq.${encodeURIComponent(fatturaId)}`,
    { headers: adminHeaders },
  );
  const fattura = f.ok ? ((await f.json()) as { officina_id: string }[])[0] : undefined;
  if (!fattura) return false;

  const s = await fetch(
    `${SUPABASE_URL}/rest/v1/utenti?select=id&attivo=eq.true&officina_id=eq.${fattura.officina_id}&email=eq.${encodeURIComponent(email)}`,
    { headers: adminHeaders },
  );
  return s.ok && ((await s.json()) as unknown[]).length > 0;
}

async function aggiornaFattura(id: string, fields: Record<string, unknown>) {
  await fetch(`${SUPABASE_URL}/rest/v1/fatture?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { ...adminHeaders, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(fields),
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return risposta({ error: "Metodo non consentito" }, 405);

  const json = await req.json().catch(() => null) as Payload | null;
  if (!json?.fattura_id || !json?.xml) {
    return risposta({ error: "fattura_id e xml richiesti" }, 400);
  }
  if (!(await autorizzato(req, json.fattura_id))) {
    return risposta({ error: "Accesso richiesto. Effettua di nuovo il login." }, 401);
  }

  // STUB: nessuna credenziale Aruba
  if (!ARUBA_USERNAME || !ARUBA_PASSWORD) {
    await aggiornaFattura(json.fattura_id, {
      sdi_status: "stub",
      sdi_errore: "Aruba non configurato (settare ARUBA_USERNAME e ARUBA_PASSWORD)",
    });
    return risposta({
      status: "stub",
      message: "Aruba non configurato. Per attivare l'invio automatico aggiungi ARUBA_USERNAME e ARUBA_PASSWORD alle env vars Supabase. Per ora puoi scaricare l'XML e caricarlo manualmente sul portale Aruba.",
    });
  }

  try {
    // 1) Login Aruba: ottieni token bearer
    const loginResp = await fetch(`${ARUBA_BASE_URL}/services/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: ARUBA_USERNAME, password: ARUBA_PASSWORD }),
    });
    if (!loginResp.ok) {
      const errBody = await loginResp.text();
      throw new Error(`Login Aruba fallito (${loginResp.status}): ${errBody.slice(0, 300)}`);
    }
    const loginData = await loginResp.json();
    const token = loginData.token || loginData.access_token;
    const userId = loginData.userId || loginData.user_id;
    if (!token) throw new Error("Token Aruba non ricevuto dopo login");

    // 2) Upload XML
    const fileBlob = new Blob([json.xml], { type: "application/xml" });
    const formData = new FormData();
    formData.append("file", fileBlob, `${json.fattura_id}.xml`);
    const uploadUrl = userId
      ? `${ARUBA_BASE_URL}/services/${userId}/upload`
      : `${ARUBA_BASE_URL}/services/upload`;
    const upResp = await fetch(uploadUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    const upBody = await upResp.text();
    if (!upResp.ok) {
      await aggiornaFattura(json.fattura_id, {
        sdi_status: "errore",
        sdi_errore: `Upload Aruba fallito (${upResp.status}): ${upBody.slice(0, 500)}`,
      });
      return risposta({ status: "errore", error: upBody }, 500);
    }
    const upData = JSON.parse(upBody);
    const arubaId = upData.id || upData.uploadId || upData.uploadFileName || "";

    await aggiornaFattura(json.fattura_id, {
      sdi_status: "inviata",
      sdi_inviata_at: new Date().toISOString(),
      sdi_id_aruba: arubaId,
      sdi_errore: null,
    });
    return risposta({ status: "inviata", aruba_id: arubaId });
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e);
    await aggiornaFattura(json.fattura_id, {
      sdi_status: "errore",
      sdi_errore: errMsg.slice(0, 500),
    });
    return risposta({ status: "errore", error: errMsg }, 500);
  }
});
