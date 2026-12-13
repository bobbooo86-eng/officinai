import { useSyncExternalStore } from 'react';
import { subscribePwaInstall, getPwaInstallSnapshot, promptPwaInstall } from '@/lib/pwaInstall';

export function usePwaInstall() {
  const { canInstall, installed } = useSyncExternalStore(
    subscribePwaInstall,
    getPwaInstallSnapshot,
    getPwaInstallSnapshot
  );

  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  const isIOS =
    typeof navigator !== 'undefined' &&
    /iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !(window as unknown as { MSStream?: unknown }).MSStream;

  return {
    // Puo' mostrare un pulsante "Scarica l'app": o il browser ha gia'
    // offerto l'evento di installazione (Chrome/Edge/Android), o siamo
    // su iOS/Safari dove l'installazione esiste ma va fatta a mano
    // (nessun evento disponibile, serve mostrare le istruzioni).
    canShowButton: (canInstall || isIOS) && !installed && !isStandalone,
    canInstall,
    isIOS,
    isStandalone,
    installed,
    install: promptPwaInstall,
  };
}
