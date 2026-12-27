// Servidor local: entrega docs/ e executa o Code.gs real, com um arquivo no lugar do Drive.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIPOS = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

export const ACESSO = { usuario: 'teste', senha: 'senha-de-teste' };

export function criarApi(arquivoDb) {
  const props = new Map([['USUARIO', ACESSO.usuario], ['SENHA', ACESSO.senha]]);
  const arquivo = {
    getId: () => 'local',
    getBlob: () => ({ getDataAsString: () => fs.readFileSync(arquivoDb, 'utf8') }),
    setContent: (t) => fs.writeFileSync(arquivoDb, t),
  };
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v),
      deleteProperty: (k) => props.delete(k) }) },
    DriveApp: {
      createFile: (_n, t) => { if (!fs.existsSync(arquivoDb)) fs.writeFileSync(arquivoDb, t); return arquivo; },
      getFileById: () => arquivo },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, t) => crypto.createHash(alg).update(t, 'utf8').digest(),
      base64Encode: (b) => b.toString('base64') },
    Logger: { log() {} },
    ContentService: { MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
  });
  vm.runInContext(fs.readFileSync(path.join(raiz, 'apps-script/Code.gs'), 'utf8'), ctx);
  ctx.configurar();
  return {
    props,
    chave: props.get('CHAVE'),
    postar: (texto) => ctx.doPost({ postData: { contents: texto } }).t,
  };
}

export function iniciar(arquivoDb, porta = 0) {
  const api = criarApi(arquivoDb);
  const servidor = http.createServer(async (req, res) => {
    const rota = new URL(req.url, 'http://x').pathname;
    if (rota === '/api' && req.method === 'POST') {
      let corpo = '';
      for await (const parte of req) corpo += parte;
      res.setHeader('content-type', 'application/json');
      return res.end(api.postar(corpo));
    }
    const alvo = path.join(raiz, 'docs', rota === '/' ? 'index.html' : rota);
    if (!alvo.startsWith(path.join(raiz, 'docs')) || !fs.existsSync(alvo) || fs.statSync(alvo).isDirectory()) {
      res.statusCode = 404;
      return res.end();
    }
    res.setHeader('content-type', TIPOS[path.extname(alvo)] ?? 'application/octet-stream');
    res.end(fs.readFileSync(alvo));
  });
  return new Promise((ok) => servidor.listen(porta, '127.0.0.1', () =>
    ok({ servidor, chave: api.chave, url: `http://127.0.0.1:${servidor.address().port}/api` })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tmp = path.join(raiz, 'tests/.tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const s = await iniciar(path.join(tmp, 'dev-db.json'), 4173);
  fs.writeFileSync(path.join(tmp, 'conexao.json'), JSON.stringify({ url: s.url, chave: s.chave }));
  console.log(`Painel em http://localhost:4173, API em http://localhost:4173/api, login ${ACESSO.usuario} / ${ACESSO.senha}`);
}
