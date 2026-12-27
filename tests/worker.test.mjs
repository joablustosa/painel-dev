// Worker real + Code.gs real + git real (remoto bare local). Só claude e gh são simulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { iniciar } from './servidor.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));

async function cenario(modo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-w-'));
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const remoto = path.join(dir, 'remoto.git'), pasta = path.join(dir, 'repo'), dados = path.join(dir, 'worker');
  fs.mkdirSync(remoto); fs.mkdirSync(pasta); fs.mkdirSync(dados);
  g(remoto, 'init', '--bare', '-b', 'main');
  g(pasta, 'init', '-b', 'main');
  g(pasta, 'config', 'user.name', 'teste'); g(pasta, 'config', 'user.email', 'teste@example.com');
  fs.writeFileSync(path.join(pasta, 'a.txt'), 'a');
  g(pasta, 'add', '.'); g(pasta, 'commit', '-m', 'inicio');
  g(pasta, 'remote', 'add', 'origin', remoto); g(pasta, 'push', 'origin', 'main');
  const s = await iniciar(path.join(dir, 'db.json'));
  const api = async (acao, corpo = {}) => (await fetch(s.url, { method: 'POST',
    body: JSON.stringify({ chave: s.chave, acao, ...corpo }) })).json();
  fs.writeFileSync(path.join(dados, 'projetos.json'), JSON.stringify({ p: { pasta, base: 'main' } }));
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ apiUrl: s.url, chave: s.chave,
    comandos: { claude: [process.execPath, path.join(aqui, 'falso-claude.mjs')],
      gh: [process.execPath, path.join(aqui, 'falso-gh.mjs')] } }));
  const estado = path.join(dir, 'pr.json');
  const worker = () => new Promise((ok) => {
    const p = spawn(process.execPath, [path.join(aqui, '../worker/worker.mjs'), '--uma-vez'],
      { env: { ...process.env, PAINEL_DIR: dados, FALSO_MODO: modo, FALSO_PR: estado } });
    let t = ''; p.stdout.on('data', (d) => { t += d; }); p.stderr.on('data', (d) => { t += d; });
    p.on('close', () => ok(t));
  });
  await api('projetos', { projetos: ['p'] });
  await api('criar', { itens: [{ id: 'abcdef123456', titulo: 'Botão "novo" & $(calc)', projeto: 'p', detalhes: 'x' }] });
  return { g, remoto, pasta, api, worker, estado, fim: () => s.servidor.close(),
    feature: async () => (await api('listar')).features[0] };
}

test('sucesso: branch no remoto, PR e status finalizado', async () => {
  const c = await cenario('ok');
  const saida = await c.worker();
  const f = await c.feature();
  assert.equal(f.status, 'finalizado_em_pr', saida);
  assert.equal(f.pr_url, 'https://github.com/o/r/pull/1');
  assert.match(c.g(c.remoto, 'branch', '--list'), /feature\/botao-novo-calc-abcdef/);
  assert.equal(c.g(c.pasta, 'branch', '--show-current'), 'main');
  assert.equal(c.g(c.pasta, 'worktree', 'list').split('\n').length, 1);
  c.fim();
});

test('bloqueio, falta de commit e erro nunca viram PR', async () => {
  await Promise.all([['bloqueado', /preciso da chave/], ['sem-commit', /sem nenhum commit/], ['erro', /limite de uso/]]
    .map(async ([modo, esperado]) => {
      const c = await cenario(modo);
      const saida = await c.worker();
      const f = await c.feature();
      assert.equal(f.status, 'bloqueado', saida);
      assert.match(f.motivo, esperado);
      assert.equal(fs.existsSync(c.estado), false);
      c.fim();
    }));
});

test('reenvio depois de bloqueio usa outra branch', async () => {
  const c = await cenario('sem-commit');
  await c.worker();
  await c.api('reenviar', { id: 'abcdef123456' });
  await c.worker();
  assert.match((await c.feature()).branch, /-2$/);
  c.fim();
});

test('execução interrompida é bloqueada, ou concluída se o PR já existe', async () => {
  const c = await cenario('ok');
  await c.api('proxima', { projetos: ['p'] });
  await c.worker();
  assert.match((await c.feature()).motivo, /interrompido/);
  await c.api('reenviar', { id: 'abcdef123456' });
  await c.api('proxima', { projetos: ['p'] });
  await c.api('branch', { id: 'abcdef123456', branch: 'feature/x' });
  fs.writeFileSync(c.estado, JSON.stringify([{ url: 'https://github.com/o/r/pull/9' }]));
  await c.worker();
  assert.equal((await c.feature()).pr_url, 'https://github.com/o/r/pull/9');
  c.fim();
});
