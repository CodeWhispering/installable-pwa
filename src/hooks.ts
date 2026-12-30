import { useCallback, useEffect, useRef, useState } from 'react';
import type { Engine, Estado, SyncResult } from './lib/engine';

/** Estado do caderno guardado no aparelho, sempre atualizado. */
export function useEstado(engine: Engine) {
  const [estado, setEstado] = useState<Estado | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => engine.state().then((s) => alive && setEstado(s));
    load();
    const off = engine.subscribe(load);
    return () => {
      alive = false;
      off();
    };
  }, [engine]);
  return estado;
}

export function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * Sincroniza ao abrir, quando a conexão volta, quando o app volta para a frente
 * e a cada 30 s. Devolve o último resultado e uma função para sincronizar agora.
 */
export function useAutoSync(engine: Engine, enabled: boolean, online: boolean) {
  const [ultimo, setUltimo] = useState<SyncResult | null>(null);
  const [enviando, setEnviando] = useState(false);
  const mounted = useRef(true);
  const agora = useCallback(async () => {
    setEnviando(true);
    try {
      const r = await engine.sync();
      if (mounted.current) setUltimo(r);
      return r;
    } finally {
      if (mounted.current) setEnviando(false);
    }
  }, [engine]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!enabled || !online) return;
    agora();
    const t = setInterval(agora, 30_000);
    const onVisible = () => document.visibilityState === 'visible' && agora();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, online, agora]);
  return { ultimo, enviando, agora };
}
