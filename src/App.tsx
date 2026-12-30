import { useEffect, useMemo, useState } from 'react';
import { Conflicts } from './components/Conflicts';
import { DevicePanel } from './components/DevicePanel';
import { NoteEditor } from './components/NoteEditor';
import { Setup } from './components/Setup';
import { useAutoSync, useEstado, useOnline } from './hooks';
import { SITUACAO_LABEL, type Engine, type Situacao } from './lib/engine';
import { usePwa, type Pwa } from './lib/pwa';
import { ago, plural } from './util';

type Config = { demo: boolean; chaveDemo?: string };
type Filtro = 'todas' | Situacao;

export function App({ engine, pwa: pwaOverride }: { engine: Engine; pwa?: Pwa }) {
  const estado = useEstado(engine);
  const online = useOnline();
  const realPwa = usePwa();
  const pwa = pwaOverride ?? realPwa;
  const [config, setConfig] = useState<Config | null>(null);
  const sync = useAutoSync(engine, Boolean(estado?.caderno), online);
  const [aberta, setAberta] = useState<string | 'nova' | null>(null);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [painel, setPainel] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    // sem internet: usa a última config vista neste aparelho
    const saved = () => {
      try {
        return JSON.parse(localStorage.getItem('caderno-config') ?? 'null') ?? { demo: false };
      } catch {
        return { demo: false };
      }
    };
    fetch('/api/config')
      .then((r) => (r.ok ? r.json() : saved()))
      .then(
        (c: Config) => {
          setConfig(c);
          try {
            localStorage.setItem('caderno-config', JSON.stringify(c));
          } catch {
            /* armazenamento indisponível */
          }
        },
        () => setConfig(saved()),
      );
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // mudança nova na fila: envia logo (um pouco depois, para juntar edições seguidas)
  const fila = estado?.fila ?? 0;
  const { agora } = sync;
  useEffect(() => {
    if (!fila || !online) return;
    const t = setTimeout(agora, 800);
    return () => clearTimeout(t);
  }, [fila, online, agora]);

  const notas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (estado?.notas ?? []).filter((n) => (filtro === 'todas' || n.situacao === filtro) && (!q || `${n.titulo} ${n.local} ${n.texto}`.toLowerCase().includes(q)));
  }, [estado, busca, filtro]);

  // a config decide se aparece o caderno de demonstração: espera ela antes da tela inicial
  if (!estado || (!estado.caderno && !config)) return <p className="muted pad">Abrindo o caderno…</p>;
  if (!estado.caderno) return <Setup engine={engine} chaveDemo={config?.chaveDemo} online={online} />;

  const { caderno } = estado;
  const atual = aberta && aberta !== 'nova' ? estado.notas.find((n) => n.id === aberta) : undefined;
  const editing = aberta === 'nova' || Boolean(atual);
  const offline = !online || sync.ultimo?.status === 'offline';
  const status = offline
    ? { tone: 'off', text: fila ? `Sem internet · ${plural(fila, 'mudança esperando envio', 'mudanças esperando envio')}` : 'Sem internet · tudo salvo neste aparelho' }
    : sync.enviando
      ? { tone: 'busy', text: 'Sincronizando…' }
      : fila
        ? { tone: 'wait', text: plural(fila, 'mudança esperando envio', 'mudanças esperando envio') }
        : { tone: 'ok', text: caderno.ultimaSync ? `Tudo sincronizado · ${ago(caderno.ultimaSync)}` : 'Conectado' };
  const counts = (s: Situacao) => estado.notas.filter((n) => n.situacao === s).length;
  const syncNow = async () => {
    const r = await sync.agora();
    if (r.status === 'ok') setToast(r.conflitos ? plural(r.conflitos, 'conflito para resolver', 'conflitos para resolver') : 'Sincronizado.');
    else if (r.status === 'offline') setToast('Sem conexão. As mudanças continuam guardadas aqui.');
    else if (r.mensagem) setToast(r.mensagem);
    if (r.recusadas.length) setToast(`O servidor recusou: ${r.recusadas.join(' ')}`);
  };

  return (
    <div className="layout">
      <header className="top">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true" />
          <div>
            <p className="brand__app">Caderno de campo</p>
            <h1 className="brand__name">{caderno.nome}</h1>
          </div>
        </div>
        <p className={`status status--${status.tone}`} role="status" aria-live="polite">
          <span className="status__dot" aria-hidden="true" />
          {status.text}
        </p>
        <div className="top__actions">
          <button className="btn btn--ghost btn--sm" onClick={syncNow} disabled={sync.enviando || !online}>
            Sincronizar
          </button>
          {pwa.podeInstalar && (
            <button className="btn btn--ghost btn--sm" onClick={pwa.instalar}>
              Instalar app
            </button>
          )}
          <button className="btn btn--ghost btn--sm" onClick={() => setPainel(!painel)} aria-expanded={painel}>
            {caderno.dispositivo}
          </button>
        </div>
      </header>
      <main className="main">
        {pwa.atualizacao && (
          <div className="banner banner--update" role="alert">
            <span>Nova versão do app pronta.{fila ? ' Suas mudanças não enviadas continuam guardadas.' : ''}</span>
            <button className="btn btn--sm" onClick={pwa.atualizar}>
              Atualizar agora
            </button>
          </div>
        )}
        {config?.demo && <p className="banner banner--demo">Demonstração: caderno, endereços e notas inventados. O “Notebook do escritório” é um segundo aparelho simulado pelo servidor de exemplo.</p>}
        {sync.ultimo?.status === 'chave_invalida' && (
          <p className="banner banner--error" role="alert">
            O código deste caderno não vale mais. Suas mudanças continuam aqui; entre de novo pelo painel do aparelho.
          </p>
        )}
        {painel && <DevicePanel engine={engine} caderno={caderno} fila={fila} onToast={setToast} onClose={() => setPainel(false)} />}
        <Conflicts list={estado.conflitos} engine={engine} onDone={setToast} />
        <div className={`work${editing ? ' is-editing' : ''}`}>
          <section className="card list" aria-label="Notas">
            <div className="list__tools">
              <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nas notas" aria-label="Buscar nas notas" />
              <button className="btn" onClick={() => setAberta('nova')}>
                Nova nota
              </button>
            </div>
            <div className="filters" role="tablist" aria-label="Situação">
              {(['todas', 'problema', 'pendente', 'ok'] as Filtro[]).map((f) => (
                <button key={f} role="tab" aria-selected={filtro === f} onClick={() => setFiltro(f)}>
                  {f === 'todas' ? `Todas ${estado.notas.length}` : `${SITUACAO_LABEL[f]} ${counts(f)}`}
                </button>
              ))}
            </div>
            {notas.length === 0 ? (
              <p className="muted pad">{estado.notas.length ? 'Nada com esse filtro.' : 'Nenhuma nota ainda. Crie a primeira; funciona sem internet.'}</p>
            ) : (
              <ul className="notes">
                {notas.map((n) => (
                  <li key={n.id}>
                    <button className={`note${n.id === aberta ? ' is-open' : ''}`} onClick={() => setAberta(n.id)}>
                      <span className={`tag tag--${n.situacao}`}>{SITUACAO_LABEL[n.situacao]}</span>
                      <span className="note__title">{n.titulo}</span>
                      {n.local && <span className="note__local">{n.local}</span>}
                      <span className="note__meta">
                        {n.pendente && <span className="chip chip--wait">esperando envio</span>}
                        {estado.conflitos.some((c) => c.id === n.id) && <span className="chip chip--conflict">conflito</span>}
                        {n.atualizadaPor} · {ago(n.atualizadaEm)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {editing ? (
            <NoteEditor key={atual?.id ?? 'nova'} engine={engine} nota={atual} onSaved={(id, m) => (setAberta(id), setToast(m))} onClose={() => setAberta(null)} />
          ) : (
            <div className="card empty-editor">
              <p className="muted">Escolha uma nota ou crie uma nova.</p>
              <p className="small muted">{pwa.offlinePronto ? 'Este app já abre sem internet.' : 'Na primeira visita com internet, o app fica guardado para abrir offline.'}</p>
            </div>
          )}
        </div>
      </main>
      {toast && (
        <p className="toast" role="status">
          {toast}
        </p>
      )}
    </div>
  );
}
