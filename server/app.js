/**
 * Rotas HTTP do caderno. O código do caderno vai no cabeçalho `Authorization: Bearer cdc_...`.
 */
import { createHttpServer, createRouter, readJson, sendJson } from './http.js';

export function createNotebookServer({ store, staticDir = null, trustProxy = false, demo = null, rateLimit = { limit: 600, windowMs: 60_000 } }) {
  const bearer = (req) => {
    const h = String(req.headers.authorization ?? '');
    return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  };
  const body = async (req) => (req.headers['content-type'] ? readJson(req, { limit: 512 * 1024 }) : {});

  const router = createRouter()
    .get('/api/config', ({ res }) => sendJson(res, 200, demo ? { demo: true, chaveDemo: demo.chave } : { demo: false }))
    .post('/api/cadernos', async ({ req, res }) => sendJson(res, 201, store.createNotebook(await body(req))))
    .get('/api/caderno', ({ req, res }) => sendJson(res, 200, store.info(bearer(req))))
    .post('/api/sync', async ({ req, res }) => sendJson(res, 200, store.sync(bearer(req), await body(req))));

  return createHttpServer({ router, staticDir, rateLimit, trustProxy });
}
