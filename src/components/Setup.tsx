import { useState, type FormEvent } from 'react';
import { ValidationError, type Engine } from '../lib/engine';
import { Field } from './Field';

type Props = { engine: Engine; chaveDemo?: string; online: boolean };

/** Primeiro acesso: criar um caderno ou entrar em um que já existe. */
export function Setup({ engine, chaveDemo, online }: Props) {
  const [dispositivo, setDispositivo] = useState(chaveDemo ? 'Celular da vistoria' : '');
  const [nome, setNome] = useState('');
  const [chave, setChave] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErrors({});
    try {
      await fn();
    } catch (e) {
      setErrors(e instanceof ValidationError ? e.details : { geral: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const create = (e: FormEvent) => (e.preventDefault(), go(() => engine.createNotebook(nome, dispositivo)));
  const join = (e: FormEvent) => (e.preventDefault(), go(() => engine.join(chave, dispositivo)));
  return (
    <main className="setup">
      <div className="setup__intro">
        <p className="eyebrow">Caderno de campo</p>
        <h1>Anote na vistoria, mesmo sem sinal.</h1>
        <p>As notas ficam guardadas neste aparelho e vão para o servidor quando a internet volta. Outros aparelhos do mesmo caderno recebem as mudanças, e se duas pessoas mexerem no mesmo campo, o app pergunta qual fica.</p>
        {!online && <p className="error">Sem internet agora. Para criar ou entrar num caderno, conecte uma vez; depois ele funciona offline.</p>}
      </div>
      <div className="setup__forms">
        <Field label="Nome deste aparelho" error={errors.dispositivo} hint="Aparece para os outros: “editado por …”">
          {(p) => <input {...p} value={dispositivo} onChange={(e) => setDispositivo(e.target.value)} placeholder="ex.: Celular da Ana" maxLength={40} />}
        </Field>
        {chaveDemo && (
          <section className="card card--demo">
            <h2>Demonstração</h2>
            <p className="muted">Um caderno de exemplo já preenchido, com notas feitas pelo “Notebook do escritório”.</p>
            <button className="btn" disabled={busy} onClick={() => go(() => engine.join(chaveDemo, dispositivo))}>
              Usar o caderno de demonstração
            </button>
          </section>
        )}
        <form className="card" onSubmit={create} noValidate aria-label="Criar caderno">
          <h2>Criar um caderno</h2>
          <Field label="Nome do caderno" error={errors.nome}>
            {(p) => <input {...p} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="ex.: Vistoria Rua das Palmeiras" maxLength={60} />}
          </Field>
          <button className="btn" disabled={busy}>
            Criar
          </button>
        </form>
        <form className="card" onSubmit={join} noValidate aria-label="Entrar com código">
          <h2>Entrar com código</h2>
          <Field label="Código do caderno" error={errors.chave} hint="Está em “Este aparelho”, no aparelho que criou o caderno.">
            {(p) => <input {...p} value={chave} onChange={(e) => setChave(e.target.value)} placeholder="cdc_…" className="mono" autoComplete="off" spellCheck={false} />}
          </Field>
          <button className="btn btn--ghost" disabled={busy}>
            Entrar
          </button>
        </form>
        {errors.geral && (
          <p className="error" role="alert">
            {errors.geral}
          </p>
        )}
      </div>
    </main>
  );
}
