import { useState } from 'react';
import { CAMPO_LABEL, SITUACAO_LABEL, type CampoNome, type Conflito, type Engine, type Situacao } from '../lib/engine';

const show = (campo: string, v: unknown) => (campo === 'situacao' ? SITUACAO_LABEL[v as Situacao] : String(v ?? '') || '(vazio)');

function FieldConflict({ c, engine, onDone }: { c: Conflito; engine: Engine; onDone: (m: string) => void }) {
  const campos = c.conflitos.filter((x) => x.campo !== '_apagada');
  const [escolha, setEscolha] = useState<Partial<Record<CampoNome, 'meu' | 'servidor'>>>({});
  const pronto = campos.every((x) => escolha[x.campo as CampoNome]);
  return (
    <>
      <p className="small">O mesmo campo mudou aqui e em outro aparelho. Os outros campos já foram juntados; escolha o que fica nestes:</p>
      {campos.map((x) => (
        <fieldset key={x.campo} className="choice">
          <legend>{CAMPO_LABEL[x.campo as CampoNome]}</legend>
          <label className={escolha[x.campo as CampoNome] === 'meu' ? 'is-on' : ''}>
            <input type="radio" name={`${c.id}-${x.campo}`} onChange={() => setEscolha({ ...escolha, [x.campo]: 'meu' })} />
            <span className="choice__who">Deste aparelho</span>
            <span className="choice__val">{show(x.campo, x.meu)}</span>
          </label>
          <label className={escolha[x.campo as CampoNome] === 'servidor' ? 'is-on' : ''}>
            <input type="radio" name={`${c.id}-${x.campo}`} onChange={() => setEscolha({ ...escolha, [x.campo]: 'servidor' })} />
            <span className="choice__who">De {x.por}</span>
            <span className="choice__val">{show(x.campo, x.servidor)}</span>
          </label>
        </fieldset>
      ))}
      <button className="btn" disabled={!pronto} onClick={() => engine.resolve(c.id, escolha).then(() => onDone('Conflito resolvido.'))}>
        Resolver
      </button>
    </>
  );
}

/** Conflitos que voltaram da sincronização e esperam a pessoa decidir. */
export function Conflicts({ list, engine, onDone }: { list: Conflito[]; engine: Engine; onDone: (m: string) => void }) {
  if (!list.length) return null;
  return (
    <section className="conflicts" aria-label="Conflitos">
      <h2>
        {list.length === 1 ? '1 conflito para resolver' : `${list.length} conflitos para resolver`}
      </h2>
      {list.map((c) => {
        const por = c.conflitos[0]?.por ?? 'outro aparelho';
        return (
          <article key={c.id} className="card conflict">
            <h3>{c.nota.titulo}</h3>
            {c.motivo === 'campos' && <FieldConflict c={c} engine={engine} onDone={onDone} />}
            {c.motivo === 'editada' && (
              <>
                <p className="small">
                  Você apagou esta nota aqui, mas <strong>{por}</strong> mexeu nela depois.
                </p>
                <div className="row">
                  <button className="btn btn--danger" onClick={() => engine.resolve(c.id, 'apagar').then(() => onDone('Nota apagada.'))}>
                    Apagar mesmo assim
                  </button>
                  <button className="btn btn--ghost" onClick={() => engine.resolve(c.id, 'manter').then(() => onDone('A nota continua.'))}>
                    Manter a nota
                  </button>
                </div>
              </>
            )}
            {c.motivo === 'apagada' && (
              <>
                <p className="small">
                  <strong>{por}</strong> apagou esta nota, mas você tinha mudado {Object.keys(c.meus).map((k) => CAMPO_LABEL[k as CampoNome].toLowerCase()).join(', ')} aqui.
                </p>
                <div className="row">
                  <button className="btn" onClick={() => engine.resolve(c.id, 'restaurar').then(() => onDone('Nota restaurada com a sua versão.'))}>
                    Restaurar com a minha versão
                  </button>
                  <button className="btn btn--ghost" onClick={() => engine.resolve(c.id, 'aceitar').then(() => onDone('A nota ficou apagada.'))}>
                    Deixar apagada
                  </button>
                </div>
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
