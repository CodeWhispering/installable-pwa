// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { createEngine } from '../src/lib/engine';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
let server;
let online = true;
const noPwa = { atualizacao: false, offlinePronto: true, podeInstalar: false, instalar: async () => {}, atualizar: () => {} };
const newEngine = () => createEngine({ dbName: `ui-${Math.random()}`, idb: new IDBFactory(), fetchImpl: (p, i) => globalThis.fetch(p, i), online: () => online, channel: null });
const setOnline = (v) =>
  act(() => {
    online = v;
    window.dispatchEvent(new Event(v ? 'online' : 'offline'));
  });

beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  globalThis.fetch = (url, opts) => {
    if (!online) return Promise.reject(new TypeError('Failed to fetch'));
    return nodeFetch(server.base + url, opts);
  };
  window.confirm = () => true;
});
beforeEach(() => {
  online = true;
  localStorage.clear();
});
afterEach(cleanup);
afterAll(async () => {
  globalThis.fetch = nodeFetch;
  await server?.stop();
});

async function enterDemo(user, engine = newEngine()) {
  render(<App engine={engine} pwa={noPwa} />);
  await user.click(await screen.findByRole('button', { name: 'Usar o caderno de demonstração' }));
  await screen.findByText('Porta corta-fogo');
  return engine;
}

describe('interface (React)', () => {
  it('criar caderno pede nome do aparelho; depois cria nota e ela é enviada', async () => {
    const user = userEvent.setup();
    render(<App engine={newEngine()} pwa={noPwa} />);
    const form = await screen.findByRole('form', { name: 'Criar caderno' });
    await user.clear(screen.getByLabelText('Nome deste aparelho'));
    await user.type(within(form).getByLabelText('Nome do caderno'), 'Obra Centro');
    await user.click(within(form).getByRole('button', { name: 'Criar' }));
    expect(await screen.findByText('Dê um nome a este aparelho.')).toBeTruthy();
    await user.type(screen.getByLabelText('Nome deste aparelho'), 'Tablet');
    await user.click(within(form).getByRole('button', { name: 'Criar' }));
    await screen.findByText(/Nenhuma nota ainda/);
    await user.click(screen.getByRole('button', { name: 'Nova nota' }));
    await user.click(screen.getByRole('button', { name: 'Criar nota' }));
    expect(screen.getByLabelText('Título').getAttribute('aria-invalid')).toBe('true');
    await user.type(screen.getByLabelText('Título'), 'Rachadura na viga');
    await user.click(screen.getByRole('button', { name: 'Criar nota' }));
    await screen.findByText('Nota criada neste aparelho.');
    await waitFor(() => expect(document.querySelector('.status').textContent).toMatch(/Tudo sincronizado/), { timeout: 5000 });
  });

  it('sem internet grava e mostra a fila; quando a conexão volta, envia sozinho', async () => {
    const user = userEvent.setup();
    await enterDemo(user);
    setOnline(false);
    await user.click(screen.getByRole('button', { name: 'Nova nota' }));
    await user.type(screen.getByLabelText('Título'), 'Corrimão solto');
    await user.click(screen.getByRole('radio', { name: 'Problema' }));
    await user.click(screen.getByRole('button', { name: 'Criar nota' }));
    await waitFor(() => expect(document.querySelector('.status').textContent).toBe('Sem internet · 1 mudança esperando envio'));
    const item = screen.getByRole('button', { name: /Corrimão solto/ });
    expect(within(item).getByText('esperando envio')).toBeTruthy();
    setOnline(true);
    await waitFor(() => expect(document.querySelector('.status').textContent).toMatch(/Tudo sincronizado/), { timeout: 5000 });
    expect(within(screen.getByRole('button', { name: /Corrimão solto/ })).queryByText('esperando envio')).toBeNull();
  });

  it('conflito com outro aparelho: escolhe o que fica, campo a campo', async () => {
    const user = userEvent.setup();
    const engine = await enterDemo(user);
    // outro aparelho no mesmo caderno
    const other = newEngine();
    await other.join((await engine.state()).caderno.chave, 'Notebook 2');
    const id = (await other.state()).notas.find((n) => n.titulo === 'Porta corta-fogo').id;
    setOnline(false);
    await user.click(screen.getByRole('button', { name: /Porta corta-fogo/ }));
    const area = screen.getByLabelText('Anotação');
    await user.clear(area);
    await user.type(area, 'Trocar a mola');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    online = true; // o outro aparelho tem internet
    await other.save(id, { texto: 'Mola regulada' });
    await other.sync();
    setOnline(true);
    const box = await screen.findByRole('region', { name: 'Conflitos' });
    const resolver = within(box).getByRole('button', { name: 'Resolver' });
    expect(resolver.disabled).toBe(true);
    await user.click(within(box).getByRole('radio', { name: /Deste aparelho/ }));
    await user.click(resolver);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Conflitos' })).toBeNull());
    await waitFor(async () => {
      await other.sync();
      expect((await other.state()).notas.find((n) => n.id === id).texto).toBe('Trocar a mola');
    }, { timeout: 5000 });
  });

  it('versão nova: mostra o aviso e só atualiza quando a pessoa pede', async () => {
    const user = userEvent.setup();
    const atualizar = vi.fn();
    const engine = newEngine();
    await engine.join((await (await nodeFetch(`${server.base}/api/config`)).json()).chaveDemo, 'Celular');
    render(<App engine={engine} pwa={{ ...noPwa, atualizacao: true, atualizar }} />);
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toMatch('Nova versão do app pronta.');
    expect(atualizar).not.toHaveBeenCalled();
    await user.click(within(banner).getByRole('button', { name: 'Atualizar agora' }));
    expect(atualizar).toHaveBeenCalledOnce();
  });
});
