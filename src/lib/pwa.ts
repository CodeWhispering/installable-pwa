/**
 * Registro do service worker, aviso de versão nova e botão de instalar.
 */
import { useEffect, useState } from 'react';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

export type Pwa = {
  /** Uma versão nova já foi baixada e espera a pessoa aceitar. */
  atualizacao: boolean;
  /** O app já abre sem internet (service worker ativo). */
  offlinePronto: boolean;
  /** O navegador ofereceu instalar. */
  podeInstalar: boolean;
  instalar: () => Promise<void>;
  atualizar: () => void;
};

export function usePwa(enabled = import.meta.env.PROD && 'serviceWorker' in navigator): Pwa {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [ready, setReady] = useState(false);
  const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let reg: ServiceWorkerRegistration | undefined;
    let reloading = false;
    const watch = (r: ServiceWorkerRegistration) => {
      if (r.waiting && navigator.serviceWorker.controller) setWaiting(r.waiting);
      r.addEventListener('updatefound', () => {
        const sw = r.installing;
        sw?.addEventListener('statechange', () => {
          // "installed" com um controlador ativo = versão nova esperando
          if (sw.state === 'installed' && navigator.serviceWorker.controller) setWaiting(sw);
          if (sw.state === 'activated') setReady(true);
        });
      });
    };
    navigator.serviceWorker.register('/sw.js').then((r) => {
      reg = r;
      watch(r);
      if (r.active) setReady(true);
    });
    // na primeira instalação o service worker assume a página sem trocar nada: não recarrega
    const hadController = Boolean(navigator.serviceWorker.controller);
    const onController = () => {
      if (reloading || !hadController) return;
      reloading = true;
      window.location.reload();
    };
    // procura versão nova quando o app volta para a frente
    const check = () => document.visibilityState === 'visible' && reg?.update().catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', onController);
    document.addEventListener('visibilitychange', check);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
      document.removeEventListener('visibilitychange', check);
    };
  }, [enabled]);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallEvent);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  return {
    atualizacao: Boolean(waiting),
    offlinePronto: ready,
    podeInstalar: Boolean(installEvent),
    instalar: async () => {
      if (!installEvent) return;
      await installEvent.prompt();
      await installEvent.userChoice;
      setInstallEvent(null);
    },
    // o controllerchange recarrega a página quando a versão nova assumir
    atualizar: () => waiting?.postMessage({ tipo: 'atualizar' }),
  };
}
