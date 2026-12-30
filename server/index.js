/**
 * Inicia o servidor do caderno (API de sincronização + app instalável). Variáveis em .env.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...a));
const { loadEnvFile } = await import('./http.js');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await loadEnvFile(resolve(root, '.env'));
const { createNotebookStore } = await import('./notebook.js');
const { createNotebookServer } = await import('./app.js');

const env = process.env;
const port = Number(env.PORT || 3068);
const host = env.HOST || '127.0.0.1';
const store = createNotebookStore(resolve(root, env.DATABASE_FILE || 'data/caderno.db'));
const dist = resolve(root, 'dist');
const server = createNotebookServer({ store, trustProxy: env.TRUST_PROXY === 'true', staticDir: env.SERVE_STATIC === 'false' ? null : existsSync(dist) ? dist : null });
const daily = setInterval(() => store.prune(), 86_400_000);
server.listen(port, host, () => {
  console.log(`Caderno em http://${host}:${port}`);
  process.send?.({ ready: true, port });
});
const stop = () => {
  clearInterval(daily);
  server.closeAllConnections?.();
  server.close(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
