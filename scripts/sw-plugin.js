/**
 * Gera o dist/sw.js no build: o service worker de src/sw.js com a lista exata de
 * arquivos do app (para funcionar offline) e uma versão calculada do conteúdo.
 * Qualquer mudança no app muda a versão, e o navegador encontra um sw.js novo.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Junta o modelo com a versão e a lista de arquivos (exportada para os testes). */
export function renderServiceWorker(template, assets, version) {
  return `// Gerado no build a partir de src/sw.js. Não edite este arquivo.\nconst VERSION = ${JSON.stringify(version)};\nconst ASSETS = ${JSON.stringify(assets, null, 2)};\n\n${template}`;
}

function walk(dir, base = dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out = out.concat(walk(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

export function serviceWorker({ template, skip = /\.(woff|map)$|^sw\.js$/ }) {
  let root = process.cwd();
  let publicDir = '';
  return {
    name: 'caderno-service-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir;
    },
    generateBundle(_options, bundle) {
      const files = new Map();
      for (const [name, item] of Object.entries(bundle)) if (!skip.test(name)) files.set(`/${name}`, item.type === 'chunk' ? item.code : item.source);
      if (publicDir) for (const rel of walk(publicDir)) if (!skip.test(rel)) files.set(`/${rel}`, readFileSync(path.join(publicDir, rel)));
      const source = readFileSync(path.resolve(root, template), 'utf8');
      const hash = createHash('sha256').update(source);
      const names = [...files.keys()].sort();
      for (const n of names) hash.update(n).update(files.get(n));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: renderServiceWorker(source, names, hash.digest('hex').slice(0, 12)) });
    },
  };
}
