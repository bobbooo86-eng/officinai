import { useState } from 'react';
import { usePwaInstall } from '@/hooks/usePwaInstall';

interface InstallAppButtonProps {
  className?: string;
  fullWidth?: boolean;
}

export function InstallAppButton({ className = '', fullWidth = false }: InstallAppButtonProps) {
  const { canShowButton, canInstall, isIOS, install } = usePwaInstall();
  const [mostraIstruzioniIOS, setMostraIstruzioniIOS] = useState(false);

  if (!canShowButton) return null;

  const handleClick = () => {
    if (canInstall) {
      install();
    } else if (isIOS) {
      setMostraIstruzioniIOS(true);
    }
  };

  return (
    <div className="relative">
      <button
        onClick={handleClick}
        className={`inline-flex items-center gap-1.5 text-sm font-semibold text-gray-600 dark:text-gray-300 hover:text-blue-600 dark:hover:text-blue-400 border border-gray-200 dark:border-gray-700 rounded-xl px-4 py-2 transition-colors cursor-pointer ${fullWidth ? 'w-full justify-center' : ''} ${className}`}
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
        </svg>
        Scarica l'app
      </button>

      {mostraIstruzioniIOS && (
        <div
          className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center p-4"
          onClick={() => setMostraIstruzioniIOS(false)}
        >
          <div
            className="bg-white dark:bg-gray-800 rounded-3xl shadow-xl w-full max-w-sm p-6 animate-fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-3">
              <h3 className="text-base font-bold text-gray-900 dark:text-white">Installa OfficinAI</h3>
              <button onClick={() => setMostraIstruzioniIOS(false)} className="text-gray-400 hover:text-gray-600 cursor-pointer text-xl leading-none" aria-label="Chiudi">✕</button>
            </div>
            <ol className="space-y-3 text-sm text-gray-600 dark:text-gray-300">
              <li className="flex items-start gap-2.5">
                <span className="shrink-0 w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 font-bold text-xs flex items-center justify-center">1</span>
                Apri questa pagina con <strong>Safari</strong>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="shrink-0 w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 font-bold text-xs flex items-center justify-center">2</span>
                Tocca l'icona <strong>Condividi</strong> (il quadrato con la freccia verso l'alto) in basso
              </li>
              <li className="flex items-start gap-2.5">
                <span className="shrink-0 w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 font-bold text-xs flex items-center justify-center">3</span>
                Scorri e tocca <strong>"Aggiungi a Home"</strong>
              </li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
