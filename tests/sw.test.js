import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { renderServiceWorker } from '../scripts/sw-plugin.js';

const template = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://caderno.exemplo.com';

/** Cache Storage em memória, com o mesmo formato da API do navegador. */
function fakeCaches(network) {
  const stores = new Map();
  const keyOf = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const s = stores.get(name);
      return { addAll: async (reqs) => Promise.all(reqs.map(async (r) => s.set(keyOf(r), await network(r)))) };
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (r, { cacheName } = {}) => stores.get(cacheName)?.get(keyOf(r)),
  };
}

/** Roda o sw.js gerado num "worker" falso e devolve os eventos que ele registrou. */
function boot({ version = 'v1', active = null, cachesState } = {}) {
  const handlers = {};
  const calls = { skipWaiting: 0, claim: 0, network: [] };
  const network = async (r) => {
    const url = typeof r === 'string' ? r : r.url;
    calls.network.push(url);
    if (calls.offline) throw new TypeError('Failed to fetch');
    return new Response(`rede:${new URL(url, ORIGIN).pathname}`);
  };
  const caches = cachesState ?? fakeCaches(network);
  const self = {
    location: new URL(ORIGIN),
    registration: { active },
    clients: { claim: async () => calls.claim++ },
    skipWaiting: async () => calls.skipWaiting++,
    addEventListener: (type, fn) => (handlers[type] = fn),
  };
  const code = renderServiceWorker(template, ['/index.html', '/assets/app-abc123.js', '/manifest.webmanifest'], version);
  vm.runInNewContext(code, { self, caches, fetch: network, Request: class extends Request { constructor(u, o) { super(new URL(u, ORIGIN), o); } }, URL, Response });
  const fire = async (type, data = {}) => {
    const waits = [];
    let responded;
    handlers[type]({ ...data, waitUntil: (p) => waits.push(p), respondWith: (p) => (responded = p) });
    await Promise.all(waits);
    return responded;
  };
  return { fire, calls, caches };
}
const request = (path, mode = 'cors', method = 'GET') => ({ url: ORIGIN + path, mode, method });

describe('service worker', () => {
  it('instala guardando os arquivos do app; na primeira vez assume logo', async () => {
    const sw = boot();
    await sw.fire('install');
    expect([...sw.caches.stores.get('caderno-v1').keys()]).toEqual(['/index.html', '/assets/app-abc123.js', '/manifest.webmanifest']);
    expect(sw.calls.skipWaiting).toBe(1);
  });

  it('versão nova espera a pessoa aceitar; ao ativar apaga o cache antigo', async () => {
    const v1 = boot();
    await v1.fire('install');
    const v2 = boot({ version: 'v2', active: {}, cachesState: v1.caches });
    await v2.fire('install');
    expect(v2.calls.skipWaiting).toBe(0);
    await v2.fire('message', { data: { tipo: 'atualizar' } });
    expect(v2.calls.skipWaiting).toBe(1);
    await v2.fire('activate');
    expect([...v1.caches.stores.keys()]).toEqual(['caderno-v2']);
    expect(v2.calls.claim).toBe(1);
  });

  it('sem internet: a navegação abre o index.html do cache e os arquivos vêm do cache', async () => {
    const sw = boot();
    await sw.fire('install');
    sw.calls.offline = true;
    const page = await sw.fire('fetch', { request: request('/qualquer/rota', 'navigate') });
    expect(await (await page).text()).toBe('rede:/index.html');
    const js = await sw.fire('fetch', { request: request('/assets/app-abc123.js') });
    expect(await (await js).text()).toBe('rede:/assets/app-abc123.js');
  });

  it('não mexe na API, em POST nem em outros domínios', async () => {
    const sw = boot();
    await sw.fire('install');
    expect(await sw.fire('fetch', { request: request('/api/sync', 'cors', 'POST') })).toBeUndefined();
    expect(await sw.fire('fetch', { request: request('/api/caderno') })).toBeUndefined();
    expect(await sw.fire('fetch', { request: { url: 'https://outro.com/x.js', mode: 'cors', method: 'GET' } })).toBeUndefined();
  });
});
