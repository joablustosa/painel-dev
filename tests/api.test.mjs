import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarApi } from './servidor.mjs';

const PR = 'https://github.com/o/r/pull/7';
const novaApi = () => {
  const db = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'painel-')), 'db.json');
  const api = criarApi(db);
  const chamar = (acao, corpo = {}) => JSON.parse(api.postar(JSON.stringify({ chave: api.chave, ...corpo, acao })));
  chamar('projetos', { projetos: ['p'] });
  return { chamar, db };
};
const item = (id, extra = {}) => ({ id, titulo: `T ${id}`, projeto: 'p', ...extra });

test('recusa chave errada e ação inexistente', () => {
  const { chamar } = novaApi();
  assert.match(chamar('listar', { chave: 'x' }).erro, /Chave/);
  assert.match(chamar('listar', { chave: undefined }).erro, /Chave/);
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
