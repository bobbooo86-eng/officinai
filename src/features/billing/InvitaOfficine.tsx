import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { linkInvito } from '@/lib/invito';
import { useAuthStore } from '@/stores/authStore';

interface Invitata {
  nome: string;
  pagante: boolean;
  nei_termini: boolean;
}

interface Programma {
  codice: string | null;
  lancio: boolean;
  scadenza: string;
  premio_il: string | null;
  validi: number;
  invitate: Invitata[];
}

const OBIETTIVO = 3;

/**
 * Promozione "Porta 3 officine": per le officine del piano Lancio.
 * compatto = riquadro breve per la Home (sparisce a promozione chiusa).
 */
export function InvitaOfficine({ compatto = false }: { compatto?: boolean }) {
  const { utente } = useAuthStore();
  const titolare = utente?.ruolo === 'titolare';
  const [prog, setProg] = useState<Programma | null>(null);
  const [copiato, setCopiato] = useState(false);
  const [ora] = useState(() => Date.now());

  useEffect(() => {
    if (!titolare) return;
    let attivo = true;
    supabase.rpc('mio_programma_inviti').then(({ data }) => {
      if (attivo && data) setProg(data as Programma);
    });
    return () => { attivo = false; };
  }, [titolare]);

  // La promozione riguarda il prezzo: la vede solo il titolare.
  if (!titolare || !prog || !prog.lancio || !prog.codice) return null;

  const scadenza = new Date(prog.scadenza);
  const giorniRimasti = Math.ceil((scadenza.getTime() - ora) / 86400000);
  const scaduta = giorniRimasti < 0;
  const vinto = !!prog.premio_il;
  if (compatto && (vinto || scaduta)) return null;

  const link = linkInvito(prog.codice);
  const messaggio =
    `Ciao! Per la mia officina uso OfficinAI: appuntamenti, preventivi, schede di lavoro e cassa tutto dal telefono. ` +
    `Iscriviti con il mio link e lo provi gratis: ${link}`;
  const condividi = () => window.open(`https://wa.me/?text=${encodeURIComponent(messaggio)}`, '_blank');
  const copia = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopiato(true);
      setTimeout(() => setCopiato(false), 2000);
    } catch {
      window.prompt('Copia il link:', link);
    }
  };

  const fatte = Math.min(prog.validi, OBIETTIVO);

  if (vinto) {
    return (
      <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 text-center">
        <div className="text-3xl mb-1">🏆</div>
        <div className="font-bold text-emerald-900">Prezzo bloccato a vita</div>
        <div className="text-sm text-emerald-800 mt-1">
          Hai portato {prog.validi} officine: il tuo abbonamento resta a 29 € al mese per sempre.
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50 to-orange-50 p-4 space-y-3">
      <div>
        <div className="font-bold text-amber-900">🏆 Porta 3 officine: 29 € al mese per sempre</div>
        <div className="text-xs text-amber-800 mt-0.5">
          {scaduta
            ? 'Il periodo per partecipare è terminato.'
            : `Se entro il ${scadenza.toLocaleDateString('it-IT')} (${giorniRimasti} giorni) porti 3 officine che attivano l'abbonamento, il tuo prezzo di lancio resta bloccato a vita invece che per 12 mesi.`}
        </div>
      </div>

      <div>
        <div className="flex justify-between text-xs font-semibold text-amber-900 mb-1">
          <span>Officine paganti portate</span>
          <span>{fatte} / {OBIETTIVO}</span>
        </div>
        <div className="h-2.5 rounded-full bg-white border border-amber-200 overflow-hidden">
          <div className="h-full bg-amber-500 transition-all" style={{ width: `${(fatte / OBIETTIVO) * 100}%` }} />
        </div>
      </div>

      {!scaduta && (
        <>
          <div className="flex items-center justify-between gap-2 rounded-xl bg-white border border-amber-200 px-3 py-2">
            <div>
              <div className="text-[10px] uppercase tracking-wide text-gray-500">Il tuo codice</div>
              <div className="font-mono font-bold text-lg text-gray-900">{prog.codice}</div>
            </div>
            <button onClick={copia} className="text-xs font-semibold text-amber-800 hover:text-amber-900 cursor-pointer">
              {copiato ? '✓ Copiato' : 'Copia link'}
            </button>
          </div>
          <button
            onClick={condividi}
            className="w-full py-3 rounded-xl bg-emerald-600 text-white font-semibold text-sm hover:bg-emerald-700 cursor-pointer transition-colors"
          >
            📲 Invia l'invito su WhatsApp
          </button>
        </>
      )}

      {!compatto && prog.invitate.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-amber-900">Officine iscritte con il tuo codice</div>
          {prog.invitate.map((i, idx) => (
            <div key={idx} className="flex justify-between text-xs bg-white/70 rounded-lg px-2.5 py-1.5">
              <span className="text-gray-800 truncate">{i.nome}</span>
              <span className={i.pagante && i.nei_termini ? 'text-emerald-700 font-semibold' : 'text-gray-500'}>
                {!i.nei_termini ? 'fuori tempo' : i.pagante ? '✓ pagante' : 'in prova'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
