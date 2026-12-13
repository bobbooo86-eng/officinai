// Cattura l'evento 'beforeinstallprompt' del browser (Chrome/Edge/Android),
// che va intercettato una sola volta non appena il browser lo emette e
// tenuto da parte per poterlo "ri-mostrare" quando l'utente preme un
// pulsante vero nell'interfaccia (il browser non lo rilascia una seconda
// volta). Import va fatto presto (da main.tsx), prima che React monti.

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = null;
    notify();
  });
}

export function subscribePwaInstall(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getPwaInstallSnapshot() {
  return { canInstall: deferredPrompt !== null, installed };
}

export async function promptPwaInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  await deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  notify();
  return outcome === 'accepted';
}
