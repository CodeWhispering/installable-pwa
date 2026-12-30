/**
 * Caderno de campo: notas que cada aparelho edita offline e sincroniza depois.
 *
 * Cada campo guarda a versão em que mudou pela última vez e o aparelho que mudou.
 * Uma mudança traz a versão em que o aparelho se baseou (`base`). Se outro aparelho
 * mudou o mesmo campo depois disso, com outro valor, é conflito, e só esse campo
 * espera a pessoa decidir. Os outros campos entram normalmente.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { openDatabase, transaction } from './db.js';
import { HttpError } from './http.js';

export const FIELDS = ['titulo', 'local', 'situacao', 'texto'];
export const SITUACOES = ['pendente', 'ok', 'problema'];
const LIMITS = { titulo: 120, local: 120, texto: 5000 };
const MAX_BATCH = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MIGRATIONS = [
  `CREATE TABLE notebooks (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     key_hash TEXT NOT NULL UNIQUE,
     seq INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE notes (
     id TEXT PRIMARY KEY,
     notebook_id INTEGER NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
     titulo TEXT NOT NULL,
     local TEXT NOT NULL DEFAULT '',
     situacao TEXT NOT NULL DEFAULT 'pendente',
     texto TEXT NOT NULL DEFAULT '',
     deleted INTEGER NOT NULL DEFAULT 0,
     version INTEGER NOT NULL,
     fields TEXT NOT NULL,           -- {"titulo": {"v": 3, "por": "Celular"}, ...}
     seq INTEGER NOT NULL,           -- posição no histórico do caderno (cursor da sincronização)
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     updated_by TEXT NOT NULL
   );
   CREATE INDEX notes_seq ON notes (notebook_id, seq);
   CREATE TABLE mutations (
     notebook_id INTEGER NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     result TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (notebook_id, id)
   );`,
];

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const invalid = (details, message = 'Confira os campos destacados.') => new HttpError(422, 'validation_failed', message, details);
const text = (v) => (typeof v === 'string' ? v.trim() : v);

/** Confere os campos que vieram numa mudança. Só os campos presentes são validados. */
export function cleanFields(input, { creating = false } = {}) {
  const out = {};
  const errors = {};
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return { out, errors: { campos: 'Envie os campos como objeto.' } };
  for (const k of Object.keys(input)) if (!FIELDS.includes(k)) errors[k] = 'Campo desconhecido.';
  for (const k of FIELDS) {
    if (!(k in input)) continue;
    const v = text(input[k]);
    if (typeof v !== 'string') errors[k] = 'Precisa ser texto.';
    else if (k === 'situacao' && !SITUACOES.includes(v)) errors[k] = 'Use pendente, ok ou problema.';
    else if (LIMITS[k] && v.length > LIMITS[k]) errors[k] = `Até ${LIMITS[k]} caracteres.`;
    else if (k === 'titulo' && !v) errors[k] = 'Dê um título à nota.';
    else out[k] = v;
  }
  if (creating && !('titulo' in input) && !errors.titulo) errors.titulo = 'Dê um título à nota.';
  return { out, errors };
}

export function createNotebookStore(file, { now = Date.now } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const q = (sql) => db.prepare(sql);

  const toNote = (r) => ({
    id: r.id,
    titulo: r.titulo,
    local: r.local,
    situacao: r.situacao,
    texto: r.texto,
    apagada: Boolean(r.deleted),
    versao: r.version,
    atualizadaEm: r.updated_at,
    atualizadaPor: r.updated_by,
  });

  function notebookFor(key) {
    const nb = typeof key === 'string' && key ? q('SELECT * FROM notebooks WHERE key_hash = ?').get(sha(key)) : null;
    if (!nb) throw new HttpError(401, 'invalid_key', 'Código do caderno inválido.');
    return nb;
  }

  function createNotebook({ nome } = {}) {
    const name = text(nome);
    if (typeof name !== 'string' || name.length < 2 || name.length > 60) throw invalid({ nome: 'Dê um nome de 2 a 60 caracteres.' });
    const key = `cdc_${randomBytes(18).toString('base64url')}`;
    const { lastInsertRowid } = q('INSERT INTO notebooks (name, key_hash, created_at) VALUES (?, ?, ?)').run(name, sha(key), now());
    return { chave: key, caderno: { id: Number(lastInsertRowid), nome: name } };
  }

  function info(key) {
    const nb = notebookFor(key);
    const n = q('SELECT COUNT(*) AS n FROM notes WHERE notebook_id = ? AND deleted = 0').get(nb.id).n;
    return { id: nb.id, nome: nb.name, notas: n };
  }

  /** Aplica uma mudança. Devolve o resultado que o aparelho recebe (e que fica guardado para repetições). */
  function apply(nb, device, m, t) {
    const row = q('SELECT * FROM notes WHERE id = ? AND notebook_id = ?').get(m.id, nb.id);
    const other = q('SELECT 1 FROM notes WHERE id = ? AND notebook_id <> ?').get(m.id, nb.id);
    if (other) throw invalid({ id: 'Esse id já existe.' });
    const bump = () => {
      const seq = nb.seq + 1;
      nb.seq = seq;
      q('UPDATE notebooks SET seq = ? WHERE id = ?').run(seq, nb.id);
      return seq;
    };

    if (!row) {
      if (m.apagar) return { mutacao: m.mutacao, status: 'aplicada', nota: null };
      const { out, errors } = cleanFields(m.campos, { creating: true });
      if (Object.keys(errors).length) throw invalid(errors);
      const fields = Object.fromEntries(FIELDS.map((f) => [f, { v: 1, por: device }]));
      const seq = bump();
      q('INSERT INTO notes (id, notebook_id, titulo, local, situacao, texto, version, fields, seq, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)').run(m.id, nb.id, out.titulo, out.local ?? '', out.situacao ?? 'pendente', out.texto ?? '', JSON.stringify(fields), seq, t, t, device);
      return { mutacao: m.mutacao, status: 'aplicada', nota: toNote(q('SELECT * FROM notes WHERE id = ?').get(m.id)) };
    }

    const fields = JSON.parse(row.fields);
    const changedByOther = (f) => fields[f] && fields[f].v > m.base && fields[f].por !== device;
    const version = row.version + 1;

    if (m.apagar) {
      if (row.deleted) return { mutacao: m.mutacao, status: 'aplicada', nota: toNote(row) };
      // alguém mexeu na nota depois que este aparelho a viu: não apaga sem perguntar
      const touched = FIELDS.filter(changedByOther);
      if (touched.length) return { mutacao: m.mutacao, status: 'conflito', motivo: 'editada', nota: toNote(row), conflitos: touched.map((f) => ({ campo: f, servidor: row[f], meu: null, por: fields[f].por })) };
      fields._apagada = { v: version, por: device };
      q('UPDATE notes SET deleted = 1, version = ?, fields = ?, seq = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(version, JSON.stringify(fields), bump(), t, device, row.id);
      return { mutacao: m.mutacao, status: 'aplicada', nota: toNote(q('SELECT * FROM notes WHERE id = ?').get(row.id)) };
    }

    const { out, errors } = cleanFields(m.campos);
    if (Object.keys(errors).length) throw invalid(errors);
    // editada aqui, apagada lá: a pessoa decide se restaura
    if (row.deleted && !m.restaurar) {
      return { mutacao: m.mutacao, status: 'conflito', motivo: 'apagada', nota: toNote(row), conflitos: [{ campo: '_apagada', servidor: true, meu: false, por: fields._apagada?.por ?? row.updated_by }] };
    }
    const conflicts = [];
    const toApply = {};
    for (const [f, value] of Object.entries(out)) {
      if (value === row[f]) continue;
      if (changedByOther(f)) conflicts.push({ campo: f, servidor: row[f], meu: value, por: fields[f].por });
      else toApply[f] = value;
    }
    const restore = row.deleted && m.restaurar;
    if (Object.keys(toApply).length || restore) {
      for (const f of Object.keys(toApply)) fields[f] = { v: version, por: device };
      if (restore) fields._apagada = { v: version, por: device };
      const sets = Object.keys(toApply).map((f) => `${f} = ?`);
      q(`UPDATE notes SET ${[...sets, 'deleted = 0', 'version = ?', 'fields = ?', 'seq = ?', 'updated_at = ?', 'updated_by = ?'].join(', ')} WHERE id = ?`).run(...Object.values(toApply), version, JSON.stringify(fields), bump(), t, device, row.id);
    }
    const note = toNote(q('SELECT * FROM notes WHERE id = ?').get(row.id));
    if (!conflicts.length) return { mutacao: m.mutacao, status: 'aplicada', nota: note };
    return { mutacao: m.mutacao, status: Object.keys(toApply).length ? 'parcial' : 'conflito', motivo: 'campos', nota: note, conflitos: conflicts };
  }

  /**
   * Uma rodada de sincronização: aplica as mudanças do aparelho, em ordem, e devolve
   * o que mudou no caderno desde o cursor dele.
   */
  function sync(key, input = {}) {
    const nb = notebookFor(key);
    const device = text(input.dispositivo);
    const errors = {};
    if (typeof device !== 'string' || !device || device.length > 40) errors.dispositivo = 'Informe o nome do aparelho (até 40 caracteres).';
    const cursor = input.cursor ?? 0;
    if (!Number.isInteger(cursor) || cursor < 0) errors.cursor = 'Cursor inválido.';
    const changes = input.mudancas ?? [];
    if (!Array.isArray(changes)) errors.mudancas = 'Envie uma lista.';
    else if (changes.length > MAX_BATCH) errors.mudancas = `No máximo ${MAX_BATCH} mudanças por vez.`;
    else
      changes.forEach((m, i) => {
        if (!m || typeof m !== 'object') errors[`mudancas.${i}`] = 'Mudança inválida.';
        else if (!UUID.test(String(m.mutacao))) errors[`mudancas.${i}.mutacao`] = 'Use um UUID.';
        else if (!UUID.test(String(m.id))) errors[`mudancas.${i}.id`] = 'Use um UUID.';
        else if (!Number.isInteger(m.base) || m.base < 0) errors[`mudancas.${i}.base`] = 'Versão base inválida.';
      });
    if (Object.keys(errors).length) throw invalid(errors);

    return transaction(db, () => {
      const t = now();
      const results = changes.map((m) => {
        const seen = q('SELECT result FROM mutations WHERE notebook_id = ? AND id = ?').get(nb.id, m.mutacao);
        if (seen) return { ...JSON.parse(seen.result), repetida: true };
        let result;
        try {
          result = apply(nb, device, m, t);
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
          // uma mudança inválida não trava a fila do aparelho: volta como recusada
          result = { mutacao: m.mutacao, status: 'recusada', erros: e.details ?? { geral: e.message } };
        }
        q('INSERT INTO mutations (notebook_id, id, result, created_at) VALUES (?, ?, ?, ?)').run(nb.id, m.mutacao, JSON.stringify(result), t);
        return result;
      });
      const rows = q('SELECT * FROM notes WHERE notebook_id = ? AND seq > ? ORDER BY seq').all(nb.id, cursor);
      return { resultados: results, notas: rows.map(toNote), cursor: nb.seq, caderno: { id: nb.id, nome: nb.name } };
    });
  }

  /** Limpa o registro de mudanças antigas (só serve para reconhecer reenvios). */
  function prune(maxAgeMs = 30 * 86_400_000) {
    return Number(q('DELETE FROM mutations WHERE created_at < ?').run(now() - maxAgeMs).changes);
  }

  return { createNotebook, info, sync, prune, newId: randomUUID, close: () => db.close() };
}
