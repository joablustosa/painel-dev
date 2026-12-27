/**
 * API do Painel Dev. O banco é o arquivo "painel-dev-features.json" no Google Drive.
 * Rode configurar() uma vez no editor: cria o arquivo e mostra a chave de acesso.
 *
 * Fluxo: novo -> em_progresso -> finalizado_em_pr
 *                      \-> bloqueado -> novo (reenviada pelo app)
 */
var ARQUIVO = 'painel-dev-features.json';
var PR_VALIDO = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
var ID_VALIDO = /^[a-z0-9-]{8,64}$/;

function configurar() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ARQUIVO_ID')) {
    var arquivo = DriveApp.createFile(
      ARQUIVO, JSON.stringify({ versao: 1, projetos: [], features: [] }, null, 2), 'application/json');
    props.setProperty('ARQUIVO_ID', arquivo.getId());
  }
  if (!props.getProperty('CHAVE')) trocarChave();
  Logger.log('Chave de acesso: ' + props.getProperty('CHAVE'));
}

/** Gera outra chave e invalida a anterior. Use se a chave vazar. */
function trocarChave() {
  var chave = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('CHAVE', chave);
  Logger.log('Nova chave de acesso: ' + chave);
}

function doGet() {
  return responder_({ ok: true, servico: 'painel-dev' });
}

function doPost(e) {
  try {
    var pedido = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var chave = props.getProperty('CHAVE');
    if (!chave || pedido.chave !== chave) throw new Error('Chave de acesso inválida.');
    if (!Object.prototype.hasOwnProperty.call(ACOES, pedido.acao)) throw new Error('Ação desconhecida.');
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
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
