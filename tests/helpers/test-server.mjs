// Servidor para os testes de interface: banco em memória e um caderno de demonstração com uma nota.
process.emitWarning = () => {};
const { randomUUID } = await import('node:crypto');
const { createNotebookStore } = await import('../../server/notebook.js');
const { createNotebookServer } = await import('../../server/app.js');

const store = createNotebookStore(':memory:');
const { chave } = store.createNotebook({ nome: 'Vistoria de teste' });
store.sync(chave, { dispositivo: 'Notebook', mudancas: [{ mutacao: randomUUID(), id: randomUUID(), base: 0, campos: { titulo: 'Porta corta-fogo', local: 'Escada', texto: 'Mola fraca' } }] });
const server = createNotebookServer({ store, demo: { chave }, rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => (server.closeAllConnections(), server.close(() => process.exit(0))));
