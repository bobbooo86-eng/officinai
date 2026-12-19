// Invio email per le Edge Functions.
// 1) Casella Aruba info@myofficinai.it via SMTP (secret SMTP_PASS, opzionale SMTP_USER).
// 2) In alternativa Resend, se e' configurato RESEND_API_KEY.
import { SMTPClient } from 'https://deno.land/x/denomailer@1.6.0/mod.ts';

const SMTP_USER = Deno.env.get('SMTP_USER') || 'info@myofficinai.it';
const SMTP_PASS = Deno.env.get('SMTP_PASS') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM_EMAIL = Deno.env.get('FROM_EMAIL') || `MyOfficinAI <${SMTP_USER}>`;

export type EsitoInvio = { success: boolean; error?: string; via?: string };

async function viaSmtp(to: string, subject: string, html: string, text?: string): Promise<EsitoInvio> {
  const client = new SMTPClient({
    connection: {
      hostname: 'smtps.aruba.it',
      port: 465,
      tls: true,
      auth: { username: SMTP_USER, password: SMTP_PASS },
    },
  });
  try {
    await client.send({
      from: FROM_EMAIL,
      to,
      subject,
      content: text ?? html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      html,
    });
    return { success: true, via: 'smtp' };
  } catch (err) {
    return { success: false, error: `SMTP: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    try { await client.close(); } catch { /* gia' chiuso */ }
  }
}

async function viaResend(to: string, subject: string, html: string): Promise<EsitoInvio> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RESEND_API_KEY}` },
    body: JSON.stringify({ from: FROM_EMAIL, to: [to], subject, html }),
  });
  if (!res.ok) return { success: false, error: `Resend: ${res.status} - ${await res.text()}` };
  return { success: true, via: 'resend' };
}

export async function inviaEmail(to: string, subject: string, html: string, text?: string): Promise<EsitoInvio> {
  if (SMTP_PASS) {
    const r = await viaSmtp(to, subject, html, text);
    if (r.success || !RESEND_API_KEY) return r;
    console.warn('[posta] SMTP fallito, provo Resend:', r.error);
  }
  if (RESEND_API_KEY) return viaResend(to, subject, html);
  return { success: false, error: 'Nessun servizio email configurato (manca SMTP_PASS).' };
}
