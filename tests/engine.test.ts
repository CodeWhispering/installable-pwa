import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createNotebookServer } from '../server/app.js';
import { createNotebookStore } from '../server/notebook.js';
import { createEngine, ValidationError } from '../src/lib/engine';

process.emitWarning = () => {};
let server: ReturnType<typeof createNotebookServer>;
let base = '';
let idb: IDBFactory;
let net = { online: true, dropResponse: false };

/** Um aparelho: banco local próprio, rede controlada pelo teste. */
function device() {
  const fetchImpl = (async (path: string, init?: RequestInit) => {
    if (!net.online) throw new TypeError('Failed to fetch');
    const res = await fetch(base + path, init);
    // o servidor recebeu e aplicou, mas a resposta se perdeu no caminho
    if (net.dropResponse) {
      net.dropResponse = false;
      throw new TypeError('network error');
    }
    return res;
  }) as typeof fetch;
  return createEngine({ dbName: `caderno-${Math.random()}`, idb, fetchImpl, online: () => net.online, channel: null });
}

beforeAll(async () => {
  server = createNotebookServer({ store: createNotebookStore(':memory:'), rateLimit: { limit: 10_000, windowMs: 60_000 } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
beforeEach(() => {
  idb = new IDBFactory();
  net = { online: true, dropResponse: false };
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function pair() {
  const a = device();
  await a.createNotebook('Vistoria', 'Celular');
  const b = device();
  await b.join((await a.state()).caderno!.chave, 'Notebook');
  return { a, b };
}

describe('motor offline-first', () => {
  it('sem internet grava na hora e enfileira; quando a conexão volta, envia e o outro aparelho recebe', async () => {
    const { a, b } = await pair();
    net.online = false;
    const id = await a.save(null, { titulo: 'Quadro de luz', situacao: 'problema' });
    await a.save(id, { texto: 'Disjuntor 3 aquecendo' });
    expect(await a.sync()).toMatchObject({ status: 'offline' });
    let s = await a.state();
    expect(s.fila).toBe(2);
    expect(s.notas[0]).toMatchObject({ titulo: 'Quadro de luz', texto: 'Disjuntor 3 aquecendo', pendente: true, versao: 0 });
    net.online = true;
    expect(await a.sync()).toMatchObject({ status: 'ok', enviadas: 2 });
    s = await a.state();
    expect(s.fila).toBe(0);
    expect(s.notas[0]).toMatchObject({ pendente: false, versao: 2 });
    await b.sync();
    expect((await b.state()).notas).toEqual([expect.objectContaining({ titulo: 'Quadro de luz', texto: 'Disjuntor 3 aquecendo', atualizadaPor: 'Celular' })]);
  });

  it('resposta perdida: reenviar não duplica a nota', async () => {
    const { a, b } = await pair();
    await a.save(null, { titulo: 'Porta' });
    net.dropResponse = true;
    expect((await a.sync()).status).toBe('offline');
    expect((await a.state()).fila).toBe(1);
    expect((await a.sync()).status).toBe('ok');
    await b.sync();
    expect((await b.state()).notas).toHaveLength(1);
  });

  it('mesmo campo editado nos dois: conflito guardado; escolher "meu" manda de novo', async () => {
    const { a, b } = await pair();
    const id = await a.save(null, { titulo: 'Janela', texto: 'Ok' });
    await a.sync();
    await b.sync();
    net.online = false;
    await a.save(id, { texto: 'Vidro trincado', situacao: 'problema' });
    net.online = true;
    await b.save(id, { texto: 'Vidro novo instalado' });
    await b.sync();
    const r = await a.sync();
    expect(r.conflitos).toBe(1);
    const s = await a.state();
    expect(s.conflitos[0]).toMatchObject({ id, motivo: 'campos', conflitos: [{ campo: 'texto', servidor: 'Vidro novo instalado', meu: 'Vidro trincado', por: 'Notebook' }] });
    // o campo sem conflito (situação) já entrou
    expect(s.notas[0]).toMatchObject({ texto: 'Vidro novo instalado', situacao: 'problema', pendente: false });
    await a.resolve(id, { texto: 'meu' });
    expect((await a.state()).notas[0]).toMatchObject({ texto: 'Vidro trincado', pendente: true });
    await a.sync();
    await b.sync();
    expect((await b.state()).notas[0]).toMatchObject({ texto: 'Vidro trincado', situacao: 'problema' });
    expect((await a.state()).conflitos).toEqual([]);
  });

  it('editei aqui e apagaram lá: posso restaurar com a minha versão', async () => {
    const { a, b } = await pair();
    const id = await a.save(null, { titulo: 'Escada' });
    await a.sync();
    await b.sync();
    await b.remove(id);
    await b.sync();
    await a.save(id, { texto: 'Corrimão solto' });
    await a.sync();
    let s = await a.state();
    expect(s.conflitos[0]).toMatchObject({ motivo: 'apagada', meus: { texto: 'Corrimão solto' } });
    expect(s.notas).toEqual([]);
    await a.resolve(id, 'restaurar');
    await a.sync();
    s = await a.state();
    expect(s.notas[0]).toMatchObject({ titulo: 'Escada', texto: 'Corrimão solto', apagada: false, pendente: false });
    await b.sync();
    expect((await b.state()).notas[0]).toMatchObject({ texto: 'Corrimão solto' });
  });

  it('valida antes de gravar e recusa código inválido', async () => {
    const a = device();
    await expect(a.join('abc', '')).rejects.toBeInstanceOf(ValidationError);
    await expect(a.join(`cdc_${'x'.repeat(24)}`, 'Celular')).rejects.toMatchObject({ details: { chave: 'Código do caderno inválido.' } });
    await a.createNotebook('Vistoria', 'Celular');
    await expect(a.save(null, { titulo: '  ' })).rejects.toMatchObject({ details: { titulo: expect.any(String) } });
    expect((await a.state()).fila).toBe(0);
  });
});
