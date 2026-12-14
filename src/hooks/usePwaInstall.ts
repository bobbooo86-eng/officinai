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
    // Il pulsante si mostra sempre, tranne quando l'app e' gia' aperta
    // come app installata: se il browser non ha (ancora) offerto
    // l'installazione automatica, il pulsante mostra le istruzioni.
    canShowButton: !installed && !isStandalone,
    canInstall,
    isIOS,
    isStandalone,
    installed,
    install: promptPwaInstall,
  };
}
