import { useEffect, useState } from 'react';
import { EVENTO_ERRORE_SALVATAGGIO } from '@/lib/erroriSalvataggio';

/** Avviso rosso in basso, mostrato per qualche secondo quando un salvataggio fallisce. */
export function AvvisoErroreSalvataggio() {
  const [visibile, setVisibile] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const mostra = () => {
      setVisibile(true);
      clearTimeout(timer);
      timer = setTimeout(() => setVisibile(false), 6000);
    };
    window.addEventListener(EVENTO_ERRORE_SALVATAGGIO, mostra);
    return () => {
      window.removeEventListener(EVENTO_ERRORE_SALVATAGGIO, mostra);
      clearTimeout(timer);
    };
  }, []);

  if (!visibile) return null;
  return (
    <div
      role="alert"
      className="fixed left-1/2 -translate-x-1/2 bottom-24 z-[100] w-[92%] max-w-sm rounded-2xl bg-red-600 text-white shadow-2xl px-4 py-3 text-sm flex items-start gap-3"
    >
      <span className="text-lg leading-none">⚠️</span>
      <div className="flex-1">
        <div className="font-semibold">Salvataggio non riuscito</div>
        <div className="text-red-100 text-xs mt-0.5">Controlla la connessione e riprova. Se il problema continua, ricarica la pagina.</div>
      </div>
      <button onClick={() => setVisibile(false)} className="text-red-100 hover:text-white cursor-pointer" aria-label="Chiudi">✕</button>
    </div>
  );
}
