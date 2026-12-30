/**
 * Motor do caderno no aparelho: grava tudo no IndexedDB primeiro e manda para o servidor
 * quando dá. Funciona igual com ou sem internet; a fila guarda as mudanças em ordem.
 */
import { openDb, tx, type Tx } from './idb';

export type Situacao = 'pendente' | 'ok' | 'problema';
export type Campos = { titulo: string; local: string; situacao: Situacao; texto: string };
export type CampoNome = keyof Campos;
export const CAMPOS: CampoNome[] = ['titulo', 'local', 'situacao', 'texto'];
export const SITUACAO_LABEL: Record<Situacao, string> = { pendente: 'Pendente', ok: 'Ok', problema: 'Problema' };
export const CAMPO_LABEL: Record<CampoNome, string> = { titulo: 'Título', local: 'Local', situacao: 'Situação', texto: 'Anotação' };

export type Nota = Campos & {
  id: string;
  apagada: boolean;
  versao: number; // versão do servidor em que esta cópia se baseia (0 = ainda não enviada)
  atualizadaEm: number;
  atualizadaPor: string;
  pendente: boolean; // tem mudança local esperando envio
};
type Mudanca = { seq?: number; mutacao: string; id: string; base: number; campos: Partial<Campos> | null; apagar?: boolean; restaurar?: boolean; criadaEm: number };
export type ConflitoCampo = { campo: CampoNome | '_apagada'; servidor: unknown; meu: unknown; por: string };
export type Conflito = { id: string; motivo: 'campos' | 'editada' | 'apagada'; conflitos: ConflitoCampo[]; nota: Omit<Nota, 'pendente'>; meus: Partial<Campos> };
type Resultado = { mutacao: string; status: 'aplicada' | 'parcial' | 'conflito' | 'recusada'; motivo?: Conflito['motivo']; nota?: Omit<Nota, 'pendente'> | null; conflitos?: ConflitoCampo[]; erros?: Record<string, string> };
export type Caderno = { chave: string; dispositivo: string; nome: string; cursor: number; ultimaSync: number | null };
export type Estado = { caderno: Caderno | null; notas: Nota[]; fila: number; conflitos: Conflito[] };
export type SyncStatus = 'ok' | 'offline' | 'erro' | 'chave_invalida' | 'sem_caderno';
export type SyncResult = { status: SyncStatus; enviadas: number; recebidas: number; conflitos: number; recusadas: string[]; mensagem?: string };

export class ValidationError extends Error {
  constructor(public details: Record<string, string>) {
    super('Confira os campos destacados.');
  }
}

const LIMITES: Partial<Record<CampoNome, number>> = { titulo: 120, local: 120, texto: 5000 };

/** As mesmas regras do servidor, para avisar antes de gravar. */
export function validar(c: Partial<Campos>, criando: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if ((criando || 'titulo' in c) && !c.titulo?.trim()) e.titulo = 'Dê um título à nota.';
  for (const k of CAMPOS) {
    const v = c[k];
    const max = LIMITES[k];
    if (typeof v === 'string' && max && v.trim().length > max) e[k] = `Até ${max} caracteres.`;
  }
  if (c.situacao !== undefined && !(c.situacao in SITUACAO_LABEL)) e.situacao = 'Escolha uma situação.';
  return e;
}

type Options = {
  dbName?: string;
  idb?: IDBFactory;
  fetchImpl?: typeof fetch;
  online?: () => boolean;
  uuid?: () => string;
  now?: () => number;
  channel?: { postMessage: (m: unknown) => void; onmessage: ((e: MessageEvent) => void) | null } | null;
};

export function createEngine({ dbName = 'caderno', idb, fetchImpl = (...a) => fetch(...a), online = () => navigator.onLine, uuid = () => crypto.randomUUID(), now = Date.now, channel }: Options = {}) {
  const dbp = openDb(dbName, idb);
  const listeners = new Set<() => void>();
  // outras abas do mesmo aparelho: avisam quando mudam alguma coisa
  const bc = channel === undefined ? (typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`${dbName}-mudou`) : null) : channel;
  const emit = (local = true) => {
    for (const fn of listeners) fn();
    if (local) bc?.postMessage('mudou');
  };
  if (bc) bc.onmessage = () => emit(false);

  const run = async <T>(stores: Parameters<typeof tx>[1], mode: IDBTransactionMode, fn: (t: Tx) => Promise<T> | T) => tx(await dbp, stores, mode, fn);
  const meta = async (t: Tx) => (await t.get<{ k: string; v: Caderno }>('meta', 'caderno'))?.v ?? null;

  async function state(): Promise<Estado> {
    return run(['notas', 'fila', 'conflitos', 'meta'], 'readonly', async (t) => {
      const notas = (await t.all<Nota>('notas')).sort((a, b) => b.atualizadaEm - a.atualizadaEm);
      return { caderno: await meta(t), notas, fila: await t.count('fila'), conflitos: await t.all<Conflito>('conflitos') };
    });
  }

  const call = async (path: string, init: RequestInit & { chave?: string } = {}) => {
    const { chave, ...rest } = init;
    return fetchImpl(path, { ...rest, headers: { 'Content-Type': 'application/json', ...(chave ? { Authorization: `Bearer ${chave}` } : {}) } });
  };
  const apiError = async (res: Response) => {
    const body = await res.json().catch(() => null);
    if (body?.error?.details) return new ValidationError(body.error.details);
    return new Error(body?.error?.message ?? `Erro ${res.status}.`);
  };

  async function connect(chave: string, dispositivo: string, nome: string) {
    await run(['notas', 'fila', 'conflitos', 'meta'], 'readwrite', async (t) => {
      for (const s of ['notas', 'fila', 'conflitos'] as const) await t.clear(s);
      await t.put('meta', { k: 'caderno', v: { chave, dispositivo, nome, cursor: 0, ultimaSync: null } satisfies Caderno });
    });
    emit();
    return sync();
  }

  /** Cria um caderno no servidor (precisa de internet) e entra nele. */
  async function createNotebook(nome: string, dispositivo: string) {
    const e: Record<string, string> = {};
    if (nome.trim().length < 2) e.nome = 'Dê um nome de 2 a 60 caracteres.';
    if (!dispositivo.trim()) e.dispositivo = 'Dê um nome a este aparelho.';
    if (Object.keys(e).length) throw new ValidationError(e);
    if (!online()) throw new Error('Criar um caderno precisa de internet. Depois disso, ele funciona offline.');
    const res = await call('/api/cadernos', { method: 'POST', body: JSON.stringify({ nome }) });
    if (!res.ok) throw await apiError(res);
    const r = (await res.json()) as { chave: string; caderno: { nome: string } };
    return connect(r.chave, dispositivo.trim(), r.caderno.nome);
  }

  /** Entra num caderno que já existe, pelo código. */
  async function join(chave: string, dispositivo: string) {
    const e: Record<string, string> = {};
    if (!/^cdc_[\w-]{20,}$/.test(chave.trim())) e.chave = 'O código começa com cdc_.';
    if (!dispositivo.trim()) e.dispositivo = 'Dê um nome a este aparelho.';
    if (Object.keys(e).length) throw new ValidationError(e);
    if (!online()) throw new Error('Entrar num caderno precisa de internet na primeira vez.');
    const res = await call('/api/caderno', { chave: chave.trim() });
    if (res.status === 401) throw new ValidationError({ chave: 'Código do caderno inválido.' });
    if (!res.ok) throw await apiError(res);
    const info = (await res.json()) as { nome: string };
    return connect(chave.trim(), dispositivo.trim(), info.nome);
  }

  async function leave() {
    await run(['notas', 'fila', 'conflitos', 'meta'], 'readwrite', async (t) => {
      for (const s of ['notas', 'fila', 'conflitos', 'meta'] as const) await t.clear(s);
    });
    emit();
  }

  async function renameDevice(dispositivo: string) {
    if (!dispositivo.trim() || dispositivo.trim().length > 40) throw new ValidationError({ dispositivo: 'De 1 a 40 caracteres.' });
    await run(['meta'], 'readwrite', async (t) => {
      const c = await meta(t);
      if (c) await t.put('meta', { k: 'caderno', v: { ...c, dispositivo: dispositivo.trim() } });
    });
    emit();
  }

  /** Grava na hora no aparelho e põe a mudança na fila. Devolve o id da nota. */
  async function save(id: string | null, campos: Partial<Campos>) {
    const limpos = Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, typeof v === 'string' && k !== 'texto' ? v.trim() : v])) as Partial<Campos>;
    const errors = validar(limpos, !id);
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const nid = id ?? uuid();
    const changed = await run(['notas', 'fila', 'meta'], 'readwrite', async (t) => {
      const c = await meta(t);
      const atual = id ? await t.get<Nota>('notas', id) : undefined;
      if (id && !atual) throw new Error('Essa nota não existe mais neste aparelho.');
      const diff = atual ? (Object.fromEntries(Object.entries(limpos).filter(([k, v]) => atual[k as CampoNome] !== v)) as Partial<Campos>) : { titulo: '', local: '', situacao: 'pendente' as Situacao, texto: '', ...limpos };
      if (!Object.keys(diff).length) return false;
      const nota: Nota = { titulo: '', local: '', situacao: 'pendente', texto: '', apagada: false, versao: 0, ...atual, ...diff, id: nid, atualizadaEm: now(), atualizadaPor: c?.dispositivo ?? '', pendente: true };
      await t.put('notas', nota);
      await t.add('fila', { mutacao: uuid(), id: nid, base: atual?.versao ?? 0, campos: diff, criadaEm: now() } satisfies Mudanca);
      return true;
    });
    if (changed) emit();
    return nid;
  }

  async function remove(id: string) {
    await run(['notas', 'fila'], 'readwrite', async (t) => {
      const atual = await t.get<Nota>('notas', id);
      if (!atual) return;
      await t.del('notas', id);
      await t.add('fila', { mutacao: uuid(), id, base: atual.versao, campos: null, apagar: true, criadaEm: now() } satisfies Mudanca);
    });
    emit();
  }

  let inFlight: Promise<SyncResult> | null = null;
  /** Uma rodada de envio e recebimento. Chamadas simultâneas esperam a mesma rodada. */
  function sync(): Promise<SyncResult> {
    inFlight ??= doSync().finally(() => (inFlight = null));
    return inFlight;
  }

  async function doSync(): Promise<SyncResult> {
    const empty = { enviadas: 0, recebidas: 0, conflitos: 0, recusadas: [] as string[] };
    const { caderno, fila } = await run(['fila', 'meta'], 'readonly', async (t) => ({ caderno: await meta(t), fila: await t.all<Mudanca>('fila') }));
    if (!caderno) return { status: 'sem_caderno', ...empty };
    if (!online()) return { status: 'offline', ...empty };
    const lote = fila.slice(0, 200);
    let res: Response;
    try {
      res = await call('/api/sync', { method: 'POST', chave: caderno.chave, body: JSON.stringify({ dispositivo: caderno.dispositivo, cursor: caderno.cursor, mudancas: lote.map(({ seq: _seq, criadaEm: _c, ...m }) => m) }) });
    } catch {
      return { status: 'offline', ...empty };
    }
    if (res.status === 401) return { status: 'chave_invalida', ...empty, mensagem: 'O código deste caderno não vale mais.' };
    if (!res.ok) return { status: 'erro', ...empty, mensagem: (await apiError(res)).message };
    const data = (await res.json()) as { resultados: Resultado[]; notas: Omit<Nota, 'pendente'>[]; cursor: number; caderno: { nome: string } };

    const out = await run(['notas', 'fila', 'conflitos', 'meta'], 'readwrite', async (t) => {
      let conflitos = 0;
      const recusadas: string[] = [];
      const servidor = new Map<string, Omit<Nota, 'pendente'>>();
      const take = (n: Omit<Nota, 'pendente'>) => {
        const cur = servidor.get(n.id);
        if (!cur || n.versao >= cur.versao) servidor.set(n.id, n);
      };
      for (const [i, r] of data.resultados.entries()) {
        const m = lote[i];
        await t.del('fila', m.seq!);
        if (r.nota) take(r.nota);
        if (r.status === 'recusada') recusadas.push(Object.values(r.erros ?? {}).join(' '));
        if ((r.status === 'conflito' || r.status === 'parcial') && r.nota && r.motivo) {
          conflitos++;
          const antes = await t.get<Conflito>('conflitos', m.id);
          const lista = [...(antes?.conflitos ?? []).filter((c) => !r.conflitos!.some((x) => x.campo === c.campo)), ...r.conflitos!];
          await t.put('conflitos', { id: m.id, motivo: r.motivo, conflitos: lista, nota: r.nota, meus: { ...antes?.meus, ...m.campos } } satisfies Conflito);
        }
      }
      for (const n of data.notas) take(n);
      // mudanças feitas durante a rodada continuam valendo neste aparelho
      const restantes = new Set((await t.all<Mudanca>('fila')).map((m) => m.id));
      for (const n of servidor.values()) {
        if (restantes.has(n.id)) continue;
        if (n.apagada) await t.del('notas', n.id);
        else await t.put('notas', { ...n, pendente: false } satisfies Nota);
        // um conflito antigo desta nota perde o sentido se a nota sumiu
        const c = await t.get<Conflito>('conflitos', n.id);
        if (c) await t.put('conflitos', { ...c, nota: n });
      }
      const c = await meta(t);
      if (c) await t.put('meta', { k: 'caderno', v: { ...c, nome: data.caderno.nome, cursor: Math.max(c.cursor, data.cursor), ultimaSync: now() } });
      return { conflitos, recusadas };
    });
    emit();
    return { status: 'ok', enviadas: lote.length, recebidas: data.notas.length, ...out };
  }

  /**
   * Resolve um conflito.
   * - motivo "campos": `escolhas` diz, por campo, se fica o "meu" ou o do "servidor".
   * - motivo "editada" (apaguei aqui, editaram lá): "apagar" ou "manter".
   * - motivo "apagada" (editei aqui, apagaram lá): "restaurar" ou "aceitar".
   */
  async function resolve(id: string, decisao: Partial<Record<CampoNome, 'meu' | 'servidor'>> | 'apagar' | 'manter' | 'restaurar' | 'aceitar') {
    await run(['notas', 'fila', 'conflitos', 'meta'], 'readwrite', async (t) => {
      const c = await t.get<Conflito>('conflitos', id);
      if (!c) return;
      await t.del('conflitos', id);
      const cad = await meta(t);
      const base = c.nota.versao;
      const stamp = { atualizadaEm: now(), atualizadaPor: cad?.dispositivo ?? '' };
      if (decisao === 'apagar') {
        await t.del('notas', id);
        await t.add('fila', { mutacao: uuid(), id, base, campos: null, apagar: true, criadaEm: now() } satisfies Mudanca);
      } else if (decisao === 'manter' || decisao === 'aceitar') {
        if (!c.nota.apagada) await t.put('notas', { ...c.nota, pendente: false });
      } else if (decisao === 'restaurar') {
        const campos: Campos = { titulo: c.nota.titulo, local: c.nota.local, situacao: c.nota.situacao, texto: c.nota.texto, ...c.meus };
        await t.put('notas', { ...c.nota, ...campos, apagada: false, ...stamp, pendente: true } satisfies Nota);
        await t.add('fila', { mutacao: uuid(), id, base, campos, restaurar: true, criadaEm: now() } satisfies Mudanca);
      } else {
        const meus = Object.fromEntries(c.conflitos.filter((x) => x.campo !== '_apagada' && decisao[x.campo as CampoNome] === 'meu').map((x) => [x.campo, x.meu])) as Partial<Campos>;
        const atual = (await t.get<Nota>('notas', id)) ?? { ...c.nota, pendente: false };
        if (Object.keys(meus).length) {
          await t.put('notas', { ...atual, ...meus, ...stamp, pendente: true } satisfies Nota);
          await t.add('fila', { mutacao: uuid(), id, base, campos: meus, criadaEm: now() } satisfies Mudanca);
        }
      }
    });
    emit();
  }

  return {
    state,
    createNotebook,
    join,
    leave,
    renameDevice,
    save,
    remove,
    sync,
    resolve,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
