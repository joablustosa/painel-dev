'use strict';
const $ = (s, raiz = document) => raiz.querySelector(s);
const STATUS = { novo: 'Novo', em_progresso: 'Em progresso', finalizado_em_pr: 'Finalizado em PR', bloqueado: 'Bloqueado' };
const ETAPA = { novo: 1, em_progresso: 2, bloqueado: 2, finalizado_em_pr: 3 };
const PR_VALIDO = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const ATUALIZAR_MS = 20_000;

const guardar = (k, v) => localStorage.setItem(`painel.${k}`, JSON.stringify(v));
const lerLocal = (k) => { try { return JSON.parse(localStorage.getItem(`painel.${k}`)); } catch { return null; } };

let conexao = lerLocal('conexao'); // { url, sessao }; a senha não é guardada
let dados = lerLocal('dados') ?? { features: [], projetos: [], visto_em: null };
let filtro = 'todas';
let editando = null;  // feature aberta no formulário
let pendentes = null; // itens de um envio que falhou, reenviados com os mesmos ids
let aberta = null;    // id da feature no detalhe
let relogio;

async function api(acao, corpo = {}, con = conexao) {
  let r;
  try {
    // text/plain evita o preflight, que o Apps Script não responde.
    r = await fetch(con.url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...corpo, acao, sessao: con.sessao }) });
    r = await r.json();
  } catch {
    throw new Error('Sem resposta da API. Confira a internet e tente de novo.');
  }
  if (r.codigo === 'sessao' && con === conexao) {
    esquecer();
    entrar();
    erroEm($('#form-entrar'), 'Seu acesso expirou. Entre de novo.');
  }
  if (!r.ok) throw new Error(r.erro);
  return r;
}

function mostrar(tela) {
  for (const t of ['instalar', 'entrar', 'fila']) $(`#tela-${t}`).hidden = t !== tela;
}
function erroEm(raiz, texto) {
  const p = $('.erro', raiz);
  p.textContent = texto ?? '';
  p.hidden = !texto;
}
function el(tag, props = {}, ...filhos) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...filhos);
  return n;
}
function haQuanto(iso) {
  const min = Math.floor((Date.now() - new Date(iso)) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.floor(min / 60)} h`;
  return new Date(iso).toLocaleDateString('pt-BR');
}

// ---------- instalação ----------
const instalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ehIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ehCelular = ehIos || /Android/.test(navigator.userAgent);
let convite = null;

function passosInstalar(textos) {
  $('#passos-instalar').replaceChildren(...textos.map((textContent) => el('li', { textContent })));
}
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  convite = e;
  $('#btn-instalar').hidden = false;
  passosInstalar([]);
});
addEventListener('appinstalled', () => {
  $('#btn-instalar').hidden = true;
  passosInstalar(['Pronto. Abra o Painel Dev pelo ícone na tela inicial.']);
});
$('#btn-instalar').onclick = async () => {
  if (!convite) return;
  convite.prompt();
  await convite.userChoice;
  convite = null; // o navegador só aceita usar cada convite uma vez
  $('#btn-instalar').hidden = true;
  passosInstalar(['Se não instalou, abra o menu do navegador e toque em "Instalar app".']);
};
$('#btn-navegador').onclick = () => { sessionStorage.setItem('painel.navegador', '1'); entrar(); };

// ---------- login ----------
function esquecer() {
  conexao = null;
  dados = { features: [], projetos: [], visto_em: null };
  localStorage.removeItem('painel.conexao');
  localStorage.removeItem('painel.dados');
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  $('#lista').replaceChildren();
}
$('#form-entrar').onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target, botao = $('button', form);
  const url = form.url.value.trim();
  erroEm(form);
  botao.disabled = true;
  try {
    const { sessao } = await api('entrar', { usuario: form.usuario.value, senha: form.senha.value }, { url });
    conexao = { url, sessao };
    guardar('conexao', conexao);
    guardar('url', url);
    form.reset();
    entrar();
  } catch (erro) { erroEm(form, erro.message); }
  botao.disabled = false;
};
$('#btn-sair').onclick = () => {
  if (!confirm('Sair do Painel Dev neste aparelho?')) return;
  api('sair', {}, { ...conexao }).catch(() => {});
  esquecer();
  entrar();
};

// ---------- fila ----------
function receber(r) {
  dados = { features: r.features, projetos: r.projetos, visto_em: r.visto_em };
  guardar('dados', dados);
}
async function atualizar() {
  clearTimeout(relogio);
  if (!conexao) return;
  const usada = conexao;
  let aviso = '';
  try {
    const r = await api('listar');
    if (conexao !== usada) return;
    receber(r);
  } catch (e) { aviso = e.message; }
  if (!conexao) return;
  $('#aviso').textContent = aviso;
  $('#aviso').hidden = !aviso;
  desenhar();
  clearTimeout(relogio);
  if (!document.hidden) relogio = setTimeout(atualizar, ATUALIZAR_MS);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(relogio);
  else if (!$('#tela-fila').hidden) atualizar();
});

function desenhar() {
  const { features, visto_em } = dados;
  const vivo = visto_em && Date.now() - new Date(visto_em) < 5 * 60_000;
  $('#sinal').className = vivo ? 'vivo' : 'parado';
  $('#sinal-texto').textContent = !visto_em ? 'O worker do Claude ainda não foi iniciado'
    : vivo ? `Claude lendo a fila, ${haQuanto(visto_em)}` : `Claude parado, última leitura ${haQuanto(visto_em)}`;

  $('#filtros').replaceChildren(...Object.entries({ todas: 'Todas', ...STATUS }).map(([k, nome]) => {
    const n = k === 'todas' ? features.length : features.filter((f) => f.status === k).length;
    const b = el('button', { textContent: `${nome} ${n}`, onclick: () => { filtro = k; desenhar(); } });
    b.setAttribute('aria-pressed', k === filtro);
    return b;
  }));

  const visiveis = features.filter((f) => filtro === 'todas' || f.status === filtro)
    .sort((a, b) => b.atualizado_em.localeCompare(a.atualizado_em));
  $('#lista').replaceChildren(...visiveis.map((f) => {
    const trilho = el('span', { className: 'trilho' },
      ...[1, 2, 3].map((n) => el('i', { className: n <= ETAPA[f.status] ? 'feito' : '' })));
    trilho.setAttribute('aria-hidden', 'true');
    return el('li', {}, el('button', { className: f.status, onclick: () => abrir(f.id) },
      el('strong', { textContent: f.titulo }),
      el('span', { className: 'meta', textContent: [f.projeto, f.prioridade === 'alta' && 'prioridade alta', haQuanto(f.atualizado_em)].filter(Boolean).join(', ') }),
      el('span', { className: 'estado' }, trilho, STATUS[f.status])));
  }));
  $('#vazio').hidden = visiveis.length > 0;
  $('#vazio').textContent = features.length ? 'Nenhuma feature com este status.'
    : 'A fila está vazia. Adicione uma feature e o Claude começa na próxima leitura.';
  if (aberta) detalhar();
}

// ---------- detalhe ----------
const dlgDetalhe = $('#dlg-detalhe');
function abrir(id) {
  aberta = id;
  erroEm(dlgDetalhe);
  detalhar();
  dlgDetalhe.showModal();
}
dlgDetalhe.onclose = () => { aberta = null; };

function detalhar() {
  const f = dados.features.find((x) => x.id === aberta);
  if (!f) return dlgDetalhe.close();
  $('#det-titulo').textContent = f.titulo;
  $('#det-meta').textContent = [STATUS[f.status], f.projeto, f.prioridade === 'alta' && 'prioridade alta'].filter(Boolean).join(', ');
  $('#det-motivo').hidden = f.status !== 'bloqueado';
  $('#det-motivo').textContent = f.motivo;
  $('#det-texto').textContent = f.detalhes || 'Sem detalhes.';
  $('#det-historico').replaceChildren(...f.historico.map((h) => el('li', {}, el('span', { textContent: STATUS[h.status] }),
    el('time', { textContent: new Date(h.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) }))));

  const acoes = [];
  const botao = (textContent, className, onclick) => acoes.push(el('button', { textContent, className, onclick }));
  if (f.status !== 'em_progresso') {
    botao('Excluir', 'perigo', () => { if (confirm(`Excluir "${f.titulo}"?`)) agir('excluir', f.id); });
  }
  if (f.status === 'novo' || f.status === 'bloqueado') {
    botao('Editar', 'secundario', () => { dlgDetalhe.close(); formulario(f); });
  }
  if (f.status === 'bloqueado') botao('Reenviar', 'primario', () => agir('reenviar', f.id));
  if (PR_VALIDO.test(f.pr_url)) {
    acoes.push(el('a', { textContent: 'Abrir PR', className: 'primario', href: f.pr_url, target: '_blank', rel: 'noopener' }));
  }
  botao('Fechar', 'secundario', () => dlgDetalhe.close());
  $('#det-acoes').replaceChildren(...acoes);
}
async function agir(acao, id) {
  for (const b of $('#det-acoes').querySelectorAll('button')) b.disabled = true;
  try {
    await api(acao, { id });
    dlgDetalhe.close();
  } catch (e) { erroEm(dlgDetalhe, e.message); }
  atualizar();
}

// ---------- formulário ----------
const dlgForm = $('#dlg-form'), form = $('#form-feature');
function trocarModo() {
  const lista = form.modo.value === 'lista';
  $('#campos-uma').hidden = lista;
  $('#campos-lista').hidden = !lista;
}
$('#modos').onchange = trocarModo;
form.oninput = () => { pendentes = null; };

function formulario(f = null) {
  editando = f;
  pendentes = null;
  form.reset();
  erroEm(form, dados.projetos.length ? '' : 'Nenhum projeto disponível. Inicie o worker no computador para publicar a lista.');
  form.projeto.replaceChildren(...dados.projetos.map((p) => new Option(p, p)));
  $('#form-titulo').textContent = f ? 'Editar feature' : 'Adicionar features';
  $('#modos').hidden = !!f;
  if (f) {
    form.titulo.value = f.titulo;
    form.detalhes.value = f.detalhes;
    form.projeto.value = f.projeto;
    form.alta.checked = f.prioridade === 'alta';
  }
  trocarModo();
  dlgForm.showModal();
}
$('#btn-nova').onclick = () => formulario();
$('[data-fechar]', dlgForm).onclick = () => dlgForm.close();

form.onsubmit = async (e) => {
  e.preventDefault();
  const comum = { projeto: form.projeto.value, prioridade: form.alta.checked ? 'alta' : 'normal' };
  const itens = form.modo.value === 'lista' && !editando
    ? form.linhas.value.split('\n').map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean).map((titulo) => ({ ...comum, titulo }))
    : [{ ...comum, titulo: form.titulo.value.trim(), detalhes: form.detalhes.value }];
  if (!itens.length || !itens[0].titulo) return erroEm(form, 'Escreva pelo menos uma feature.');
  if (itens.some((i) => i.titulo.length > 160)) return erroEm(form, 'Cada linha pode ter até 160 caracteres. Use "Uma" para textos longos.');
  const salvar = $('.primario', form);
  erroEm(form);
  salvar.disabled = true;
  try {
    if (editando) await api('editar', { id: editando.id, dados: itens[0] });
    else {
      pendentes ??= itens.map((i) => ({ ...i, id: crypto.randomUUID() }));
      await api('criar', { itens: pendentes });
    }
    dlgForm.close();
    filtro = 'todas';
    atualizar();
  } catch (erro) { erroEm(form, erro.message); }
  salvar.disabled = false;
};

// ---------- início ----------
function entrar() {
  if (ehCelular && !instalado() && !sessionStorage.getItem('painel.navegador')) {
    if (!convite) {
      passosInstalar(ehIos
        ? ['Toque em Compartilhar, na barra do navegador.', 'Escolha "Adicionar à Tela de Início".', 'Toque em Adicionar e abra pelo ícone.']
        : ['Abra o menu do navegador (⋮).', 'Toque em "Instalar app" ou "Adicionar à tela inicial".']);
    }
    return mostrar('instalar');
  }
  if (!conexao) {
    clearTimeout(relogio);
    $('#form-entrar').url.value = lerLocal('url') ?? '';
    return mostrar('entrar');
  }
  mostrar('fila');
  desenhar();
  atualizar();
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {}); // sem ele o app só não abre offline
entrar();
