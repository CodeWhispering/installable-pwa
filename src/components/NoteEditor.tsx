import { useEffect, useState, type FormEvent } from 'react';
import { SITUACAO_LABEL, ValidationError, type Campos, type Engine, type Nota, type Situacao } from '../lib/engine';
import { ago } from '../util';
import { Field } from './Field';

const vazio: Campos = { titulo: '', local: '', situacao: 'pendente', texto: '' };
const pick = (n?: Nota): Campos => (n ? { titulo: n.titulo, local: n.local, situacao: n.situacao, texto: n.texto } : vazio);

type Props = { engine: Engine; nota?: Nota; onSaved: (id: string, msg: string) => void; onClose: () => void };

/** Formulário da nota. Grava no aparelho na hora; o envio fica com a fila. */
export function NoteEditor({ engine, nota, onSaved, onClose }: Props) {
  const [draft, setDraft] = useState<Campos>(() => pick(nota));
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // chegou versão nova do servidor e a pessoa não está editando: mostra a nova
  useEffect(() => {
    if (!dirty) setDraft(pick(nota));
  }, [nota, dirty]);
  const set = <K extends keyof Campos>(k: K, v: Campos[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setDirty(true);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const id = await engine.save(nota?.id ?? null, draft);
      setErrors({});
      setDirty(false);
      onSaved(id, nota ? 'Salvo neste aparelho.' : 'Nota criada neste aparelho.');
    } catch (err) {
      setErrors(err instanceof ValidationError ? err.details : { geral: (err as Error).message });
    }
  };
  const remove = async () => {
    if (!nota || !window.confirm(`Apagar “${nota.titulo}”? Os outros aparelhos também deixam de ver.`)) return;
    await engine.remove(nota.id);
    onClose();
  };
  return (
    <form className="card editor" onSubmit={submit} noValidate aria-label={nota ? 'Editar nota' : 'Nova nota'}>
      <div className="editor__head">
        <button type="button" className="link-btn back" onClick={onClose}>
          ← Notas
        </button>
        <h2>{nota ? 'Nota' : 'Nova nota'}</h2>
        {nota && (
          <p className="muted small">
            {nota.pendente ? <span className="chip chip--wait">esperando envio</span> : <span className="chip chip--sent">enviada</span>} editada por {nota.atualizadaPor} · {ago(nota.atualizadaEm)}
          </p>
        )}
      </div>
      <Field label="Título" error={errors.titulo}>
        {(p) => <input {...p} value={draft.titulo} onChange={(e) => set('titulo', e.target.value)} maxLength={120} placeholder="ex.: Quadro de luz do 2º andar" />}
      </Field>
      <Field label="Local" error={errors.local}>
        {(p) => <input {...p} value={draft.local} onChange={(e) => set('local', e.target.value)} maxLength={120} placeholder="ex.: Bloco B, corredor" />}
      </Field>
      <fieldset className="sit">
        <legend>Situação</legend>
        {(Object.keys(SITUACAO_LABEL) as Situacao[]).map((s) => (
          <label key={s} className={`sit__opt sit--${s}`}>
            <input type="radio" name="situacao" checked={draft.situacao === s} onChange={() => set('situacao', s)} />
            {SITUACAO_LABEL[s]}
          </label>
        ))}
      </fieldset>
      <Field label="Anotação" error={errors.texto}>
        {(p) => <textarea {...p} value={draft.texto} onChange={(e) => set('texto', e.target.value)} rows={8} maxLength={5000} placeholder="O que você viu, medidas, o que precisa ser feito…" />}
      </Field>
      {errors.geral && <p className="error">{errors.geral}</p>}
      <div className="editor__actions">
        <button className="btn">{nota ? 'Salvar' : 'Criar nota'}</button>
        {dirty && nota && (
          <button type="button" className="btn btn--ghost" onClick={() => (setDraft(pick(nota)), setDirty(false))}>
            Descartar mudanças
          </button>
        )}
        {nota && (
          <button type="button" className="btn btn--danger" onClick={remove}>
            Apagar
          </button>
        )}
      </div>
    </form>
  );
}
