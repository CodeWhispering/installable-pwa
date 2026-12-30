import { randomUUID as uuid } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createNotebookStore } from '../server/notebook.js';

process.emitWarning = () => {};
let s, key, clock;
const change = (id, base, campos, extra = {}) => ({ mutacao: uuid(), id, base, campos, ...extra });
const sync = (dispositivo, mudancas, cursor = 0) => s.sync(key, { dispositivo, cursor, mudancas });

beforeEach(() => {
  clock = 1_800_000_000_000;
  s = createNotebookStore(':memory:', { now: () => ++clock });
  key = s.createNotebook({ nome: 'Obra Centro' }).chave;
});

describe('sincronização', () => {
  it('cria nota, devolve o cursor e só manda o que mudou depois dele', () => {
    const id = uuid();
    const r = sync('Celular', [change(id, 0, { titulo: 'Quadro de luz', situacao: 'problema' })]);
    expect(r.resultados[0]).toMatchObject({ status: 'aplicada', nota: { titulo: 'Quadro de luz', situacao: 'problema', versao: 1, atualizadaPor: 'Celular' } });
    expect(r.cursor).toBe(1);
    expect(sync('Notebook', [], r.cursor).notas).toEqual([]);
    sync('Celular', [change(id, 1, { texto: 'Disjuntor 3 aquecendo' })]);
    expect(sync('Notebook', [], r.cursor).notas.map((n) => n.texto)).toEqual(['Disjuntor 3 aquecendo']);
  });

  it('reenviar a mesma mudança (resposta perdida) não aplica duas vezes', () => {
    const m = change(uuid(), 0, { titulo: 'Porta' });
    const a = sync('Celular', [m]);
    const b = sync('Celular', [m]);
    expect(b.resultados[0]).toMatchObject({ repetida: true, nota: { versao: 1 } });
    expect(a.cursor).toBe(b.cursor);
  });

  it('campos diferentes editados em dois aparelhos se juntam sem conflito', () => {
    const id = uuid();
    sync('Celular', [change(id, 0, { titulo: 'Porta' })]);
    sync('Notebook', [change(id, 1, { situacao: 'ok' })]);
    const r = sync('Celular', [change(id, 1, { texto: 'Trocar a fechadura' })]);
    expect(r.resultados[0]).toMatchObject({ status: 'aplicada', nota: { situacao: 'ok', texto: 'Trocar a fechadura', versao: 3 } });
  });

  it('mesmo campo com valores diferentes vira conflito; o resto entra (parcial)', () => {
    const id = uuid();
    sync('Celular', [change(id, 0, { titulo: 'Porta' })]);
    sync('Notebook', [change(id, 1, { texto: 'Fechadura ok' })]);
    const r = sync('Celular', [change(id, 1, { texto: 'Fechadura quebrada', situacao: 'problema' })]);
    expect(r.resultados[0]).toMatchObject({ status: 'parcial', motivo: 'campos', nota: { texto: 'Fechadura ok', situacao: 'problema' }, conflitos: [{ campo: 'texto', servidor: 'Fechadura ok', meu: 'Fechadura quebrada', por: 'Notebook' }] });
    // mesmo valor nos dois lados não é conflito
    expect(sync('Celular', [change(id, 1, { texto: 'Fechadura ok' })]).resultados[0].status).toBe('aplicada');
    // a pessoa escolhe a versão dela: reenvia com a base atual
    const v = r.resultados[0].nota.versao;
    expect(sync('Celular', [change(id, v, { texto: 'Fechadura quebrada' })]).resultados[0]).toMatchObject({ status: 'aplicada', nota: { texto: 'Fechadura quebrada' } });
  });

  it('várias edições seguidas do mesmo aparelho não conflitam entre si', () => {
    const id = uuid();
    const r = sync('Celular', [change(id, 0, { titulo: 'A' }), change(id, 0, { titulo: 'B' }), change(id, 0, { titulo: 'C' })]);
    expect(r.resultados.map((x) => x.status)).toEqual(['aplicada', 'aplicada', 'aplicada']);
    expect(r.notas[0].titulo).toBe('C');
  });

  it('apagar: pede confirmação se outro aparelho mexeu depois; editar nota apagada pergunta se restaura', () => {
    const id = uuid();
    sync('Celular', [change(id, 0, { titulo: 'Janela' })]);
    sync('Notebook', [change(id, 1, { texto: 'Vidro trincado' })]);
    expect(sync('Celular', [change(id, 1, null, { apagar: true })]).resultados[0]).toMatchObject({ status: 'conflito', motivo: 'editada', conflitos: [{ campo: 'texto', por: 'Notebook' }] });
    expect(sync('Celular', [change(id, 2, null, { apagar: true })]).resultados[0]).toMatchObject({ status: 'aplicada', nota: { apagada: true } });
    const r = sync('Notebook', [change(id, 2, { situacao: 'ok' })]);
    expect(r.resultados[0]).toMatchObject({ status: 'conflito', motivo: 'apagada', conflitos: [{ campo: '_apagada', por: 'Celular' }] });
    expect(sync('Notebook', [change(id, 3, { situacao: 'ok' }, { restaurar: true })]).resultados[0]).toMatchObject({ status: 'aplicada', nota: { apagada: false, situacao: 'ok' } });
  });

  it('mudança inválida volta recusada sem travar as outras; lote e código são conferidos', () => {
    const r = sync('Celular', [change(uuid(), 0, { titulo: '' }), change(uuid(), 0, { titulo: 'Ok', situacao: 'talvez', extra: 1 }), change(uuid(), 0, { titulo: 'Boa' })]);
    expect(r.resultados.map((x) => x.status)).toEqual(['recusada', 'recusada', 'aplicada']);
    expect(Object.keys(r.resultados[1].erros).sort()).toEqual(['extra', 'situacao']);
    expect(() => s.sync('cdc_errado', { dispositivo: 'x' })).toThrow(/inválido/);
    expect(() => sync('', [{ mutacao: 'x', id: uuid(), base: 0 }])).toThrow(expect.objectContaining({ details: { dispositivo: expect.any(String), 'mudancas.0.mutacao': 'Use um UUID.' } }));
    expect(() => s.createNotebook({ nome: 'x' })).toThrow(expect.objectContaining({ status: 422 }));
  });

  it('um caderno não enxerga nem sobrescreve nota de outro', () => {
    const id = uuid();
    sync('Celular', [change(id, 0, { titulo: 'Minha' })]);
    const other = s.createNotebook({ nome: 'Outro caderno' }).chave;
    const r = s.sync(other, { dispositivo: 'X', mudancas: [change(id, 0, { titulo: 'Roubada' })] });
    expect(r.resultados[0].status).toBe('recusada');
    expect(r.notas).toEqual([]);
    expect(s.info(key)).toMatchObject({ nome: 'Obra Centro', notas: 1 });
  });
});
