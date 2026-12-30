![Caderno de campo — PWA que funciona sem internet](.github/banner.png)

# Caderno de campo — PWA que funciona sem internet

[![Testes](https://github.com/CodeWhispering/installable-pwa/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/installable-pwa/actions/workflows/testes.yml)

Um app instalável para anotar vistorias em lugares sem sinal: garagem, casa de máquinas, obra. Tudo é gravado no aparelho na hora. Quando a internet volta, as mudanças vão para o servidor e chegam aos outros aparelhos do mesmo caderno. Se duas pessoas mudaram o mesmo campo, o app pergunta qual fica.

![Lista de notas e nota aberta, tudo sincronizado](screenshots/desktop.png)

> **Demonstração:** o caderno, os endereços e as notas do `npm run demo` são inventados, e a tela avisa isso. O "Notebook do escritório" é um segundo aparelho simulado pelo servidor de exemplo.

## Fluxo principal

![Fluxo: caderno instalado, edição sem internet, conflito ao reconectar, sincronizado e aviso de versão nova](.github/fluxo.gif)

## O que ele faz

- **Abre sem internet**: o service worker (escrito à mão, sem biblioteca) guarda o app no primeiro acesso. A lista exata de arquivos é gerada no build.
- **Grava no aparelho primeiro**: as notas ficam no IndexedDB. Criar, editar e apagar funcionam igual com ou sem conexão.
- **Fila de envio**: cada mudança entra numa fila, em ordem. Ela é enviada quando a conexão volta, ao abrir o app, quando ele volta para a frente e a cada 30 s. A barra mostra "Sem internet · 2 mudanças esperando envio".
- **Reenvio seguro**: cada mudança tem um id. Se a resposta se perde no caminho e o app manda de novo, o servidor reconhece e não aplica duas vezes.
- **Conflito campo a campo**: cada campo guarda a versão e o aparelho que mexeu por último.
  - Campos diferentes editados em dois aparelhos se juntam sozinhos.
  - O mesmo campo com valores diferentes vira conflito, e a pessoa escolhe "deste aparelho" ou "de Fulano".
  - Apaguei aqui e editaram lá: "Apagar mesmo assim" ou "Manter a nota".
  - Editei aqui e apagaram lá: "Restaurar com a minha versão" ou "Deixar apagada".
- **Versão nova sem susto**: quando sai uma versão do app, ela é baixada e espera. Aparece "Nova versão do app pronta" e a troca só acontece quando a pessoa clica, para não recarregar no meio de uma anotação. As mudanças não enviadas continuam guardadas.
- **Instalável**: manifesto, ícones (inclusive "maskable") e botão "Instalar app" quando o navegador oferece.
- **Vários aparelhos**: cada caderno tem um código (`cdc_…`); outro aparelho entra com ele. Abas abertas no mesmo aparelho se avisam pelo `BroadcastChannel`.

| Sem internet | Conflito | Versão nova |
| --- | --- | --- |
| ![Duas mudanças esperando envio](screenshots/offline.png) | ![Escolha campo a campo](screenshots/conflito.png) | ![Aviso de nova versão](screenshots/nova-versao.png) |

| Primeiro acesso | Celular | Nota no celular |
| --- | --- | --- |
| ![Criar ou entrar num caderno](screenshots/inicio.png) | ![Lista no celular](screenshots/mobile.png) | ![Nota aberta no celular](screenshots/mobile-nota.png) |

Os prints da tela sem internet foram feitos com o navegador realmente offline: a página foi recarregada sem rede e abriu pelo service worker.

## Como rodar

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto com os dados de demonstração.

Precisa do Node 22.13 ou mais novo (usa o `node:sqlite` embutido). Funciona no Windows, no Linux e no macOS.

```bash
npm install
npm run build
npm run demo        # http://localhost:3068
```

Para testar o modo offline: abra o app uma vez, depois use o DevTools (Application → Service Workers → Offline, ou Network → Offline) e recarregue.

Para usar de verdade:

```bash
cp .env.example .env    # no Windows: copy .env.example .env
npm run build
npm start
```

Fora do `localhost`, o service worker só funciona com HTTPS (regra dos navegadores). Ponha o servidor atrás de um proxy com TLS e `TRUST_PROXY=true`.

Em desenvolvimento, `npm run dev` sobe a API e o Vite juntos. O service worker só é registrado no build de produção, para não guardar arquivos velhos enquanto você edita.

## Como a sincronização funciona

O aparelho manda numa única chamada as mudanças da fila e o cursor (até onde ele já recebeu):

```http
POST /api/sync
Authorization: Bearer cdc_...

{ "dispositivo": "Celular da vistoria", "cursor": 12,
  "mudancas": [{ "mutacao": "<uuid>", "id": "<uuid da nota>", "base": 3,
                 "campos": { "texto": "Disjuntor 3 a 68 °C" } }] }
```

O servidor aplica uma por uma, em ordem, numa transação, e devolve:

- o resultado de cada mudança: `aplicada`, `parcial` (parte entrou, parte é conflito), `conflito` ou `recusada` (com o erro de cada campo);
- as notas que mudaram depois do cursor;
- o cursor novo.

A regra de conflito: um campo só conflita se **outro** aparelho mudou esse campo depois da versão `base`, com um valor diferente. Por isso várias edições seguidas do mesmo aparelho, enviadas juntas, não conflitam entre si.

| Rota | O que faz |
| --- | --- |
| `POST /api/cadernos` | Cria um caderno; devolve o código (aparece uma vez) |
| `GET /api/caderno` | Nome e total de notas (confere o código) |
| `POST /api/sync` | Envia mudanças e recebe o que mudou |

O código é guardado no servidor só como hash. Quem tem o código lê e edita o caderno; o app avisa isso na tela onde ele aparece.

## Arquitetura

```mermaid
flowchart LR
  UI["React"] --> ENG["lib/engine.ts<br/>fila de mudanças"]
  ENG --> IDB[("IndexedDB<br/>notas + fila")]
  SW["Service worker<br/>(gerado no build)"] -.->|"cache dos arquivos"| UI
  ENG -->|"POST /api/sync<br/>mudanças + cursor"| API["server/notebook.js"]
  API -->|"aplicadas / conflito /<br/>o que mudou depois do cursor"| ENG
  API --> DB[("SQLite<br/>versões por campo")]
```

## Decisões técnicas

- O app grava primeiro no **IndexedDB** e envia depois: funciona igual com ou sem internet.
- Sincronização numa chamada só, com **cursor**: o aparelho manda a fila e recebe o que mudou desde a última vez.
- Conflito **por campo**, só quando outro aparelho mudou o mesmo campo depois da versão-base; o usuário escolhe o que fica.
- Cada mudança tem um id (`mutacao`): reenviar depois de uma queda de rede não aplica duas vezes.
- O service worker é gerado no build com a lista exata de arquivos; versão nova só entra quando o usuário aceita.

## Estrutura

```
server/
  notebook.js   regras: cadernos, versões por campo, conflitos, idempotência
  app.js        rotas HTTP
  http.js, db.js
scripts/
  sw-plugin.js  plugin do Vite que gera dist/sw.js com a lista de arquivos e a versão
  demo.mjs      caderno de exemplo
src/
  sw.js         service worker (modelo)
  lib/idb.ts    IndexedDB com promessas
  lib/engine.ts motor offline: fila, sincronização, conflitos
  lib/pwa.ts    registro do service worker, versão nova e instalação
  components/   tela inicial, editor, conflitos, painel do aparelho
public/         manifesto e ícones
```

## Testes

```bash
npm test
```

21 testes:

- **servidor** (`tests/notebook.test.js`):
  - cursor e reenvio sem duplicar;
  - campos diferentes que se juntam e o mesmo campo que conflita (resultado parcial);
  - edições seguidas do mesmo aparelho, que não conflitam;
  - apagar contra editar, e restaurar;
  - mudança inválida recusada sem travar as outras;
  - isolamento entre cadernos.
- **motor do aparelho** (`tests/engine.test.ts`, IndexedDB simulado com `fake-indexeddb` e servidor real):
  - fila offline que vai quando a conexão volta;
  - resposta perdida sem duplicar;
  - conflito e escolha "meu";
  - nota apagada em outro aparelho restaurada com a minha versão.
- **service worker** (`tests/sw.test.js`): roda o `sw.js` gerado num worker simulado e confere:
  - o que entra no cache;
  - a espera da versão nova até a pessoa aceitar;
  - a limpeza do cache antigo;
  - a navegação offline;
  - que `/api` e `POST` passam direto.
- **interface** (`tests/ui.test.jsx`, jsdom com servidor real):
  - criar caderno e nota;
  - fila offline e envio automático;
  - conflito resolvido na tela com outro aparelho;
  - aviso de versão nova.

O fluxo completo no Chrome de verdade foi conferido no roteiro dos prints:

1. Entrar no caderno.
2. Ficar offline e recarregar.
3. Editar e criar notas sem rede.
4. Outro aparelho mexe na mesma nota.
5. Voltar a rede, ver o conflito e resolver.
6. Publicar uma versão nova e atualizar.

## Licença

MIT. A dependência de testes `fake-indexeddb` é Apache-2.0.
