import { useState, type FormEvent } from 'react';
import { ValidationError, type Caderno, type Engine } from '../lib/engine';
import { plural } from '../util';
import { Field } from './Field';

/** Este aparelho: nome, código para entrar em outro aparelho e sair do caderno. */
export function DevicePanel({ engine, caderno, fila, onToast, onClose }: { engine: Engine; caderno: Caderno; fila: number; onToast: (m: string) => void; onClose: () => void }) {
  const [nome, setNome] = useState(caderno.dispositivo);
  const [erro, setErro] = useState<string | null>(null);
  const [ver, setVer] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await engine.renameDevice(nome);
      setErro(null);
      onToast('Nome do aparelho salvo.');
    } catch (err) {
      setErro(err instanceof ValidationError ? err.details.dispositivo : (err as Error).message);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(caderno.chave);
      onToast('Código copiado.');
    } catch {
      setVer(true);
    }
  };
  const leave = async () => {
    const aviso = fila ? `\n\nAtenção: ${plural(fila, 'mudança ainda não foi enviada e será perdida', 'mudanças ainda não foram enviadas e serão perdidas')}.` : '';
    if (!window.confirm(`Sair do caderno “${caderno.nome}” neste aparelho? As notas continuam no servidor.${aviso}`)) return;
    await engine.leave();
  };
  return (
    <section className="card device" aria-label="Este aparelho">
      <div className="row between">
        <h2>Este aparelho</h2>
        <button className="link-btn" onClick={onClose}>
          Fechar
        </button>
      </div>
      <form onSubmit={save} className="row end" noValidate>
        <Field label="Nome do aparelho" error={erro ?? undefined} className="grow">
          {(p) => <input {...p} value={nome} onChange={(e) => setNome(e.target.value)} maxLength={40} />}
        </Field>
        <button className="btn btn--ghost">Salvar</button>
      </form>
      <div>
        <p className="label">Código do caderno</p>
        <p className="small muted">Para usar em outro aparelho: abra o app lá e escolha “Entrar com código”. Quem tem o código lê e edita o caderno.</p>
        <div className="row">
          <code className="key">{ver ? caderno.chave : `${caderno.chave.slice(0, 4)}${'•'.repeat(16)}`}</code>
          <button className="link-btn" onClick={() => setVer(!ver)}>
            {ver ? 'Esconder' : 'Mostrar'}
          </button>
          <button className="link-btn" onClick={copy}>
            Copiar
          </button>
        </div>
      </div>
      <button className="btn btn--danger" onClick={leave}>
        Sair deste caderno
      </button>
    </section>
  );
}
