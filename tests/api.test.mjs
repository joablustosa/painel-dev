import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarApi, ACESSO } from './servidor.mjs';

const PR = 'https://github.com/o/r/pull/7';
const novaApi = () => {
  const db = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'painel-')), 'db.json');
  const api = criarApi(db);
  const chamar = (acao, corpo = {}) => JSON.parse(api.postar(JSON.stringify({ chave: api.chave, ...corpo, acao })));
  chamar('projetos', { projetos: ['p'] });
  const doApp = (acao, corpo = {}) => JSON.parse(api.postar(JSON.stringify({ ...corpo, acao })));
  return { chamar, doApp, db, props: api.props };
};
const item = (id, extra = {}) => ({ id, titulo: `T ${id}`, projeto: 'p', ...extra });

test('recusa chave errada e ação inexistente', () => {
  const { chamar } = novaApi();
  assert.match(chamar('listar', { chave: 'x' }).erro, /Chave/);
  assert.equal(chamar('listar', { chave: undefined }).codigo, 'sessao');
  assert.match(chamar('constructor').erro, /desconhecida/);
});

test('fluxo completo novo, em progresso, PR e persistência', () => {
  const { chamar, db } = novaApi();
  assert.ok(chamar('criar', { itens: [item('aaaaaaaa')] }).ok);
  assert.equal(chamar('proxima', { projetos: ['p'] }).feature.status, 'em_progresso');
  assert.match(chamar('editar', { id: 'aaaaaaaa', dados: item('aaaaaaaa') }).erro, /em_progresso/);
  assert.match(chamar('excluir', { id: 'aaaaaaaa' }).erro, /em_progresso/);
  assert.match(chamar('concluir', { id: 'aaaaaaaa', pr_url: 'javascript:alert(1)' }).erro, /inválido/);
  assert.ok(chamar('concluir', { id: 'aaaaaaaa', pr_url: PR }).ok);
  assert.ok(chamar('concluir', { id: 'aaaaaaaa', pr_url: PR }).ok);
  const f = JSON.parse(fs.readFileSync(db, 'utf8')).features[0];
  assert.deepEqual(f.historico.map((h) => h.status), ['novo', 'em_progresso', 'finalizado_em_pr']);
});

test('não reserva a mesma feature duas vezes e devolve a órfã', () => {
  const { chamar } = novaApi();
  chamar('criar', { itens: [item('aaaaaaaa'), item('bbbbbbbb')] });
  chamar('proxima', { projetos: ['p'] });
  const r = chamar('proxima', { projetos: ['p'] });
  assert.equal(r.feature, null);
  assert.equal(r.orfas[0].id, 'aaaaaaaa');
});

test('prioridade alta primeiro; projeto desconhecido fica na fila', () => {
  const { chamar } = novaApi();
  chamar('criar', { itens: [item('aaaaaaaa'), item('bbbbbbbb', { prioridade: 'alta' })] });
  assert.equal(chamar('proxima', { projetos: ['outro'] }).feature, null);
  assert.equal(chamar('proxima', { projetos: ['p'] }).feature.id, 'bbbbbbbb');
});

test('reenvio do mesmo id não duplica; lote inválido não grava nada', () => {
  const { chamar } = novaApi();
  chamar('criar', { itens: [item('aaaaaaaa')] });
  chamar('criar', { itens: [item('aaaaaaaa')] });
  assert.equal(chamar('listar').features.length, 1);
  assert.equal(chamar('criar', { itens: [item('bbbbbbbb'), item('cccccccc', { titulo: ' ' })] }).ok, false);
  assert.equal(chamar('listar').features.length, 1);
});

test('bloqueada volta para novo só por reenvio', () => {
  const { chamar } = novaApi();
  chamar('criar', { itens: [item('aaaaaaaa')] });
  chamar('proxima', { projetos: ['p'] });
  chamar('bloquear', { id: 'aaaaaaaa', motivo: 'faltou acesso' });
  assert.equal(chamar('proxima', { projetos: ['p'] }).feature, null);
  chamar('reenviar', { id: 'aaaaaaaa' });
  assert.equal(chamar('proxima', { projetos: ['p'] }).feature.id, 'aaaaaaaa');
});

test('login: só entra com usuário e senha certos, e a sessão só faz ações do app', () => {
  const { doApp, props } = novaApi();
  assert.equal(props.has('SENHA'), false);
  assert.equal([...props.values()].some((v) => v.includes(ACESSO.senha)), false);
  assert.match(doApp('entrar', { ...ACESSO, senha: 'x' }).erro, /incorretos/);
  assert.match(doApp('entrar', { ...ACESSO, usuario: 'x' }).erro, /incorretos/);
  assert.match(doApp('entrar').erro, /incorretos/);
  const { sessao } = doApp('entrar', { ...ACESSO, usuario: ' Teste ' });
  assert.ok(doApp('listar', { sessao }).ok);
  assert.match(doApp('proxima', { sessao, projetos: ['p'] }).erro, /não permitida/);
  assert.equal(doApp('listar', { sessao: 'constructor' }).codigo, 'sessao');
  assert.equal(JSON.stringify([...props]).includes(sessao), false);
  doApp('sair', { sessao });
  assert.equal(doApp('listar', { sessao }).codigo, 'sessao');
});

test('login: cinco erros bloqueiam novas entradas, mas não quem já entrou', () => {
  const { doApp, props } = novaApi();
  const { sessao } = doApp('entrar', ACESSO);
  for (let i = 0; i < 5; i++) doApp('entrar', { ...ACESSO, senha: 'x' });
  assert.match(doApp('entrar', ACESSO).erro, /Muitas tentativas/);
  assert.ok(doApp('listar', { sessao }).ok);
  props.set('ERROS', JSON.stringify({ n: 0, ate: Date.now() - 1 }));
  assert.ok(doApp('entrar', ACESSO).ok);
});

test('login: sessão vencida é recusada', () => {
  const { doApp, props } = novaApi();
  const { sessao } = doApp('entrar', ACESSO);
  const s = JSON.parse(props.get('SESSOES'));
  for (const k in s) s[k] = Date.now() - 1;
  props.set('SESSOES', JSON.stringify(s));
  assert.equal(doApp('listar', { sessao }).codigo, 'sessao');
});
