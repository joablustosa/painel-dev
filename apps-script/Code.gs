/**
 * API do Painel Dev. O banco é o arquivo "painel-dev-features.json" no Google Drive.
 *
 * Antes de rodar configurar(), crie em Configurações do projeto > Propriedades do script:
 *   USUARIO  o usuário do app
 *   SENHA    a senha do app (configurar() troca por um hash e apaga o texto)
 * configurar() cria o arquivo no Drive e mostra a chave do worker.
 * O app entra com usuário e senha; só o worker usa a chave.
 *
 * Fluxo: novo -> em_progresso -> finalizado_em_pr
 *                      \-> bloqueado -> novo (reenviada pelo app)
 */
var ARQUIVO = 'painel-dev-features.json';
var PR_VALIDO = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
var ID_VALIDO = /^[a-z0-9-]{8,64}$/;
var ACOES_DO_APP = ['listar', 'criar', 'editar', 'reenviar', 'excluir'];
var DIAS_SESSAO = 90;
var MAX_SESSOES = 20;
var MAX_ERROS = 5;
var MINUTOS_BLOQUEIO = 15;

function configurar() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ARQUIVO_ID')) {
    var arquivo = DriveApp.createFile(
      ARQUIVO, JSON.stringify({ versao: 1, projetos: [], features: [] }, null, 2), 'application/json');
    props.setProperty('ARQUIVO_ID', arquivo.getId());
  }
  if (!props.getProperty('CHAVE')) trocarChave();
  var senha = props.getProperty('SENHA');
  if (senha) {
    var sal = Utilities.getUuid();
    props.setProperty('SENHA_SAL', sal);
    props.setProperty('SENHA_HASH', hash_(sal + senha));
    props.deleteProperty('SENHA');
    props.deleteProperty('SESSOES'); // senha nova encerra os acessos antigos
    props.deleteProperty('ERROS');
  }
  if (!props.getProperty('USUARIO') || !props.getProperty('SENHA_HASH')) {
    throw new Error('Crie as propriedades USUARIO e SENHA e rode configurar() de novo.');
  }
  Logger.log('Login do app configurado. Chave do worker: ' + props.getProperty('CHAVE'));
}

/** Gera outra chave do worker e invalida a anterior. Use se a chave vazar. */
function trocarChave() {
  var chave = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('CHAVE', chave);
  Logger.log('Nova chave do worker: ' + chave);
}

function doGet() {
  return responder_({ ok: true, servico: 'painel-dev' });
}

function doPost(e) {
  try {
    var pedido = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (pedido.acao === 'entrar') return responder_(entrar_(pedido, props));
      if (pedido.acao === 'sair') return responder_(sair_(pedido, props));
      var recusa = autorizar_(pedido, props);
      if (recusa) return responder_(recusa);
      if (!Object.prototype.hasOwnProperty.call(ACOES, pedido.acao)) throw new Error('Ação desconhecida.');
      var arquivo = DriveApp.getFileById(props.getProperty('ARQUIVO_ID'));
      var texto = arquivo.getBlob().getDataAsString('UTF-8');
      var db = JSON.parse(texto);
      var resposta = ACOES[pedido.acao](db, pedido, props) || {};
      var novo = JSON.stringify(db, null, 2);
      if (novo !== texto) arquivo.setContent(novo);
      resposta.ok = true;
      return responder_(resposta);
    } finally {
      lock.releaseLock();
    }
  } catch (erro) {
    return responder_({ ok: false, erro: String(erro.message || erro) });
  }
}

// ---- acesso ----

/** A chave (worker) libera tudo; a sessão (app) libera só as ações do app. */
function autorizar_(p, props) {
  if (p.chave) {
    return p.chave === props.getProperty('CHAVE') ? null : { ok: false, erro: 'Chave de acesso inválida.' };
  }
  var validade = p.sessao ? sessoes_(props)[hash_(String(p.sessao))] : 0;
  if (!validade) return { ok: false, codigo: 'sessao', erro: 'Entre com usuário e senha.' };
  if (ACOES_DO_APP.indexOf(p.acao) < 0) return { ok: false, erro: 'Ação não permitida.' };
  return null;
}

function entrar_(p, props) {
  var erros = JSON.parse(props.getProperty('ERROS') || '{"n":0,"ate":0}');
  if (erros.ate > Date.now()) {
    return { ok: false, erro: 'Muitas tentativas. Tente de novo em ' +
      Math.ceil((erros.ate - Date.now()) / 60000) + ' min.' };
  }
  var esperado = props.getProperty('SENHA_HASH');
  var usuario = String(props.getProperty('USUARIO') || '').trim().toLowerCase();
  var certo = esperado && usuario &&
    String(p.usuario || '').trim().toLowerCase() === usuario &&
    hash_(props.getProperty('SENHA_SAL') + String(p.senha || '')) === esperado;
  if (!certo) {
    erros.n += 1;
    if (erros.n >= MAX_ERROS) erros = { n: 0, ate: Date.now() + MINUTOS_BLOQUEIO * 60000 };
    props.setProperty('ERROS', JSON.stringify(erros));
    return { ok: false, erro: 'Usuário ou senha incorretos.' };
  }
  props.deleteProperty('ERROS');
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var sessoes = sessoes_(props);
  sessoes[hash_(token)] = Date.now() + DIAS_SESSAO * 86400000;
  Object.keys(sessoes).sort(function (a, b) { return sessoes[b] - sessoes[a]; })
    .slice(MAX_SESSOES).forEach(function (h) { delete sessoes[h]; });
  props.setProperty('SESSOES', JSON.stringify(sessoes));
  return { ok: true, sessao: token };
}

function sair_(p, props) {
  var sessoes = sessoes_(props);
  delete sessoes[hash_(String(p.sessao || ''))];
  props.setProperty('SESSOES', JSON.stringify(sessoes));
  return { ok: true };
}

/** Sessões válidas: hash do token -> validade. */
function sessoes_(props) {
  var todas = JSON.parse(props.getProperty('SESSOES') || '{}');
  Object.keys(todas).forEach(function (h) { if (todas[h] < Date.now()) delete todas[h]; });
  return todas;
}

function hash_(texto) {
  return Utilities.base64Encode(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8));
}

var ACOES = {
  // ---- usadas pelo app ----
  listar: function (db, p, props) {
    return { features: db.features, projetos: db.projetos, visto_em: props.getProperty('VISTO_EM') };
  },

  criar: function (db, p) {
    if (!Array.isArray(p.itens) || !p.itens.length || p.itens.length > 50) {
      throw new Error('Envie de 1 a 50 features.');
    }
    p.itens.forEach(function (item) {
      if (!ID_VALIDO.test(item.id)) throw new Error('Id inválido.');
      // O app repete o mesmo id quando reenvia após falha de rede.
      if (db.features.some(function (f) { return f.id === item.id; })) return;
      var agora = new Date().toISOString();
      var feature = { id: item.id, status: 'novo', pr_url: '', branch: '', motivo: '',
        criado_em: agora, atualizado_em: agora, historico: [{ status: 'novo', em: agora }] };
      preencher_(db, feature, item);
      db.features.push(feature);
    });
  },

  editar: function (db, p) {
    var f = buscar_(db, p.id);
    exigir_(f, ['novo', 'bloqueado']);
    preencher_(db, f, p.dados || {});
    f.atualizado_em = new Date().toISOString();
  },

  reenviar: function (db, p) {
    var f = buscar_(db, p.id);
    exigir_(f, ['bloqueado']);
    f.motivo = '';
    f.branch = '';
    mudar_(f, 'novo');
  },

  excluir: function (db, p) {
    var f = buscar_(db, p.id);
    exigir_(f, ['novo', 'bloqueado', 'finalizado_em_pr']);
    db.features.splice(db.features.indexOf(f), 1);
  },

  // ---- usadas pelo worker do Claude ----
  projetos: function (db, p) {
    db.projetos = p.projetos.map(String);
  },

  /** Reserva a próxima feature nova. Só é chamada com o worker ocioso, então o que
   *  estiver em progresso ficou órfão e é devolvido antes de reservar outra. */
  proxima: function (db, p, props) {
    props.setProperty('VISTO_EM', new Date().toISOString());
    var orfas = db.features.filter(function (f) { return f.status === 'em_progresso'; });
    if (orfas.length) return { orfas: orfas, feature: null };
    var fila = db.features.filter(function (f) {
      return f.status === 'novo' && p.projetos.indexOf(f.projeto) >= 0;
    }).sort(function (a, b) {
      return (b.prioridade === 'alta') - (a.prioridade === 'alta') ||
        (a.criado_em < b.criado_em ? -1 : a.criado_em > b.criado_em ? 1 : 0);
    });
    if (fila.length) mudar_(fila[0], 'em_progresso');
    return { orfas: [], feature: fila[0] || null };
  },

  /** Sinal de vida enquanto o Claude desenvolve. */
  pulso: function (db, p, props) {
    props.setProperty('VISTO_EM', new Date().toISOString());
  },

  branch: function (db, p) {
    var f = buscar_(db, p.id);
    exigir_(f, ['em_progresso']);
    f.branch = String(p.branch).slice(0, 200);
  },

  concluir: function (db, p) {
    var f = buscar_(db, p.id);
    if (!PR_VALIDO.test(p.pr_url)) throw new Error('Link de PR inválido.');
    if (f.status === 'finalizado_em_pr' && f.pr_url === p.pr_url) return;
    exigir_(f, ['em_progresso']);
    f.pr_url = p.pr_url;
    mudar_(f, 'finalizado_em_pr');
  },

  bloquear: function (db, p) {
    var f = buscar_(db, p.id);
    if (f.status === 'bloqueado') return;
    exigir_(f, ['em_progresso']);
    f.motivo = String(p.motivo || 'Sem motivo informado.').slice(0, 2000);
    mudar_(f, 'bloqueado');
  }
};

function buscar_(db, id) {
  var f = db.features.filter(function (x) { return x.id === id; })[0];
  if (!f) throw new Error('Feature não encontrada.');
  return f;
}

function exigir_(f, permitidos) {
  if (permitidos.indexOf(f.status) < 0) {
    throw new Error('A feature está em "' + f.status + '" e não aceita essa ação.');
  }
}

function mudar_(f, status) {
  f.status = status;
  f.atualizado_em = new Date().toISOString();
  f.historico.push({ status: status, em: f.atualizado_em });
}

function preencher_(db, f, dados) {
  var titulo = String(dados.titulo || '').trim();
  if (!titulo) throw new Error('Dê um título para a feature.');
  if (db.projetos.indexOf(dados.projeto) < 0) throw new Error('Escolha um projeto da lista.');
  f.titulo = titulo.slice(0, 160);
  f.detalhes = String(dados.detalhes || '').trim().slice(0, 8000);
  f.projeto = dados.projeto;
  f.prioridade = dados.prioridade === 'alta' ? 'alta' : 'normal';
}

function responder_(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto))
    .setMimeType(ContentService.MimeType.JSON);
}
