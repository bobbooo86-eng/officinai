import { useState } from 'react';
import { usePwaInstall } from '@/hooks/usePwaInstall';

interface InstallAppButtonProps {
  className?: string;
  fullWidth?: boolean;
  variant?: 'outline' | 'hero';
}

function Passo({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="shrink-0 w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 font-bold text-xs flex items-center justify-center">{n}</span>
      <span>{children}</span>
    </li>
  );
}

export function InstallAppButton({ className = '', fullWidth = false, variant = 'outline' }: InstallAppButtonProps) {
  const { canShowButton, canInstall, isIOS, install } = usePwaInstall();
  const [mostraIstruzioni, setMostraIstruzioni] = useState(false);

  if (!canShowButton) return null;

  const handleClick = async () => {
    if (canInstall) {
      await install();
    } else {
      setMostraIstruzioni(true);
    }
  };

  const stile =
    variant === 'hero'
      ? 'px-6 py-3.5 text-base font-bold bg-gray-900 dark:bg-white text-white dark:text-gray-900 rounded-2xl hover:opacity-90 shadow-lg'
      : 'px-4 py-2 text-sm font-semibold text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-xl hover:text-blue-600 dark:hover:text-blue-400';

  return (
    <>
      <button
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer ${stile} ${fullWidth ? 'w-full' : ''} ${className}`}
      >
        <svg className={variant === 'hero' ? 'w-5 h-5' : 'w-4 h-4'} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
        </svg>
        Scarica l'app
      </button>

      {mostraIstruzioni && (
        <div
          className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center p-4"
          onClick={() => setMostraIstruzioni(false)}
        >
          <div
            className="bg-white dark:bg-gray-800 rounded-3xl shadow-xl w-full max-w-sm p-6 text-left animate-fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <img src="/icons/icon-192.png" alt="" className="w-10 h-10 rounded-xl" />
                <h3 className="text-base font-bold text-gray-900 dark:text-white">Installa OfficinAI</h3>
              </div>
              <button onClick={() => setMostraIstruzioni(false)} className="text-gray-400 hover:text-gray-600 cursor-pointer text-xl leading-none" aria-label="Chiudi">✕</button>
            </div>
            <ol className="space-y-3 text-sm text-gray-600 dark:text-gray-300">
              {isIOS ? (
                <>
                  <Passo n={1}>Apri questa pagina con <strong>Safari</strong></Passo>
                  <Passo n={2}>Tocca l'icona <strong>Condividi</strong> (il quadrato con la freccia verso l'alto)</Passo>
                  <Passo n={3}>Scorri e tocca <strong>"Aggiungi a Home"</strong></Passo>
                </>
              ) : (
                <>
                  <Passo n={1}>Tocca il menu <strong>⋮</strong> in alto a destra del browser</Passo>
                  <Passo n={2}>Tocca <strong>"Installa app"</strong> oppure <strong>"Aggiungi a schermata Home"</strong></Passo>
                  <Passo n={3}>Conferma: l'icona di OfficinAI comparirà sul telefono o sul desktop</Passo>
                </>
              )}
            </ol>
          </div>
        </div>
      )}
    </>
  );
}
