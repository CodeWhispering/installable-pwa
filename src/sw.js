/* global VERSION, ASSETS */
/**
 * Service worker do caderno, escrito à mão.
 *
 * - Instala: guarda no cache todos os arquivos do app (lista gerada no build).
 * - Navegação e arquivos do app: vêm do cache primeiro. Abre sem internet.
 * - /api/: passa direto. Os dados ficam no IndexedDB e a fila de envio cuida da volta da conexão.
 * - Versão nova: instala e espera. O app mostra "Nova versão" e só troca quando a pessoa aceita,
 *   para não recarregar no meio de uma anotação.
 */
const CACHE = `caderno-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })));
      // primeira instalação: não há versão antiga para respeitar
      if (!self.registration.active) await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith('caderno-') && name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.tipo === 'atualizar') self.skipWaiting();
  if (event.data?.tipo === 'versao') event.source?.postMessage({ tipo: 'versao', versao: VERSION });
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(caches.match('/index.html', { cacheName: CACHE }).then((hit) => hit ?? fetch(request)));
    return;
  }
  event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then((hit) => hit ?? fetch(request)));
});
