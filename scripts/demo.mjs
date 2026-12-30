/**
 * Demonstração: caderno de exemplo com notas inventadas, feitas pelo
 * "Notebook do escritório" (um segundo aparelho simulado). Banco em memória.
 *
 *   npm run build && npm run demo     → http://localhost:3068
 *   node scripts/demo.mjs --porta 3100
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.emitWarning = () => {};
const { createNotebookStore } = await import('../server/notebook.js');
const { createNotebookServer } = await import('../server/app.js');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--porta');
const port = i > 0 ? Number(process.argv[i + 1]) : 3068;

let offset = -26 * 3_600_000;
const store = createNotebookStore(':memory:', { now: () => Date.now() + offset });
const { chave } = store.createNotebook({ nome: 'Vistoria Rua das Palmeiras, 120' });
const notas = [
  ['Bomba d’água', 'Casa de máquinas', 'ok', 'Funcionando; ruído normal. Próxima revisão em março.'],
  ['Extintores', 'Portaria e escadas', 'ok', 'Todos dentro da validade (até 08/2027). Lacres conferidos.'],
  ['Porta corta-fogo', 'Escada, 3º andar', 'pendente', 'A mola fecha devagar. Ver com a manutenção se troca ou regula.'],
  ['Infiltração no teto da garagem', 'Subsolo, vaga 14', 'problema', 'Mancha de uns 40 cm perto do ralo. Fotografar de novo depois da chuva.'],
  ['Quadro de luz do 2º andar', 'Bloco B, corredor', 'problema', 'Disjuntor 3 aquecendo. Medir com o termômetro na próxima visita.'],
];
for (const [titulo, local, situacao, texto] of notas) {
  store.sync(chave, { dispositivo: 'Notebook do escritório', mudancas: [{ mutacao: randomUUID(), id: randomUUID(), base: 0, campos: { titulo, local, situacao, texto } }] });
  offset += 5 * 3_600_000;
}
offset = 0;

const dist = resolve(root, 'dist');
const server = createNotebookServer({ store, demo: { chave }, staticDir: existsSync(dist) ? dist : null });
server.listen(port, '127.0.0.1', () => {
  console.log(`Demonstração em http://localhost:${port} (dados inventados)`);
  process.send?.({ ready: true, port });
});
const stop = () => (server.closeAllConnections(), server.close(() => process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
