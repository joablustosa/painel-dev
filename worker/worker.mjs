// Lê a fila no Drive (via Apps Script) e desenvolve as features com status "novo".
// Os status são trocados por este script, a partir do que git e gh confirmam.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const dados = process.env.PAINEL_DIR ?? aqui; // os testes usam outra pasta
const ler = (nome) => JSON.parse(fs.readFileSync(path.join(dados, nome), 'utf8'));
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const log = (...m) => console.log(new Date().toLocaleTimeString('pt-BR'), ...m);

if (!fs.existsSync(path.join(dados, 'config.json'))) {
  console.error('Falta worker/config.json. Copie config.exemplo.json e preencha apiUrl e chave.');
  process.exit(1);
}
const config = { intervaloSegundos: 60, limiteMinutos: 120, ...ler('config.json') };
const projetos = ler('projetos.json');
const claudeExe = path.join(process.env.APPDATA ?? '',
  'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe');
const comandos = { git: ['git'], gh: ['gh'],
  claude: [fs.existsSync(claudeExe) ? claudeExe : 'claude'], ...config.comandos };

async function api(acao, corpo = {}, tentativas = 4) {
  for (let i = 1; ; i++) {
    let json;
    try {
      const r = await fetch(config.apiUrl, { method: 'POST', signal: AbortSignal.timeout(45_000),
        headers: { 'content-type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...corpo, acao, chave: config.chave }) });
      json = await r.json();
    } catch (e) {
      if (i >= tentativas) throw new Error(`API indisponível (${acao}): ${e.message}`);
      await pausa(i * 2000);
      continue;
    }
    if (!json.ok) throw new Error(json.erro);
    return json;
  }
}

/** Roda um programa sem shell: texto da feature nunca vira comando. */
function rodar(nome, args, { cwd, entrada, limiteMs = 180_000, arquivoLog } = {}) {
  const [exe, ...fixos] = comandos[nome];
  return new Promise((ok, falha) => {
    const p = spawn(exe, [...fixos, ...args], { cwd, windowsHide: true });
    let saida = '', erros = '', estourou = false;
    const relogio = setTimeout(() => {
      estourou = true;
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
      else p.kill('SIGKILL');
    }, limiteMs);
    p.stdout.setEncoding('utf8').on('data', (d) => { saida += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { erros += d; });
    p.stdin.on('error', () => {});
    p.on('error', (e) => { clearTimeout(relogio); falha(new Error(`${nome}: ${e.message}`)); });
    p.on('close', (codigo) => {
      clearTimeout(relogio);
      if (arquivoLog) fs.writeFileSync(arquivoLog, `${saida}\n--- stderr ---\n${erros}`);
      if (estourou) falha(new Error(`${nome} passou do limite de ${Math.round(limiteMs / 60000)} min.`));
      else if (codigo) falha(new Error(`${nome} ${args[0] ?? ''} falhou: ${(erros || saida).trim().slice(-800)}`));
      else ok(saida.trim());
    });
    p.stdin.end(entrada ?? '');
  });
}

const git = (cwd, ...args) => rodar('git', args, { cwd });

async function prAberto(pasta, branch) {
  if (!branch) return '';
  const lista = JSON.parse(await rodar('gh',
    ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url'], { cwd: pasta }));
  return lista[0]?.url ?? '';
}

async function prepararWorktree(f, { pasta, base }) {
  await git(pasta, 'fetch', 'origin', base);
  const slug = f.titulo.normalize('NFD').replace(/[^\w\s-]/g, '').trim().toLowerCase()
    .replace(/[\s_-]+/g, '-').slice(0, 40).replace(/-$/, '') || 'feature';
  const nome = `${slug}-${f.id.slice(0, 6)}`;
  const raiz = path.join(path.dirname(pasta), '_painel-worktrees', path.basename(pasta));
  // Uma nova tentativa ganha outro sufixo; o trabalho anterior fica preservado.
  for (let n = 1; ; n++) {
    const sufixo = n > 1 ? `${nome}-${n}` : nome;
    const destino = path.join(raiz, sufixo), branch = `feature/${sufixo}`;
    if (fs.existsSync(destino) || await git(pasta, 'branch', '--all', '--list', branch, `*/${branch}`)) continue;
    await git(pasta, 'worktree', 'add', '--no-track', '-b', branch, destino, `origin/${base}`);
    return { destino, branch };
  }
}

const instrucoes = (f, branch) => `Implemente a feature abaixo neste repositório, de ponta a ponta.

Você está em um git worktree próprio, na branch "${branch}". Ninguém acompanha esta execução, então não faça perguntas.

- Leia e siga o CLAUDE.md do repositório, incluindo o processo que ele exigir antes do código (por exemplo, canvas SPDD).
- Fique dentro do escopo pedido e deste worktree.
- Rode os testes e o lint que o projeto tiver e corrija o que a sua mudança quebrar.
- Faça commit de tudo nesta branch. Não faça push e não abra PR: o worker faz isso depois.
- Não faça deploy, não altere dados ou serviços externos e não inclua segredos no código.

Se não der para concluir (pedido ambíguo, acesso faltando, desvio de regra que exige aprovação), pare e responda com a primeira linha "BLOQUEADO: <motivo e o que você precisa>".

Se concluir, a sua resposta final vira a descrição do PR. Escreva em português: o que mudou, como foi testado (com o resultado real) e o que ficou pendente.

<feature>
Título: ${f.titulo}

${f.detalhes || '(sem detalhes)'}
</feature>
`;

async function desenvolver(f) {
  const projeto = projetos[f.projeto];
  const { destino, branch } = await prepararWorktree(f, projeto);
  await api('branch', { id: f.id, branch });
  log(`Desenvolvendo "${f.titulo}" em ${destino}`);

  fs.mkdirSync(path.join(dados, 'logs'), { recursive: true });
  const pulso = setInterval(() => api('pulso', {}, 1).catch(() => {}), 60_000);
  let bruto;
  try {
    bruto = await rodar('claude', ['-p', '--output-format', 'json', '--permission-mode', 'auto',
      '--strict-mcp-config', '--disallowedTools',
      'Bash(git push *)', 'Bash(gh *)', 'PowerShell(git push *)', 'PowerShell(gh *)'],
    { cwd: destino, entrada: instrucoes(f, branch), limiteMs: config.limiteMinutos * 60_000,
      arquivoLog: path.join(dados, 'logs', `${f.id}.log`) });
  } finally {
    clearInterval(pulso);
  }
  const resposta = JSON.parse(bruto);
  const texto = String(resposta.result ?? '').trim();
  if (resposta.is_error) throw new Error(texto || 'O Claude terminou com erro.');
  const bloqueio = texto.match(/^\W*BLOQUEADO:\W*([\s\S]+)/);
  if (bloqueio) throw new Error(bloqueio[1]);
  if (await git(destino, 'rev-list', '--count', `origin/${projeto.base}..HEAD`) === '0') {
    throw new Error(`O Claude terminou sem nenhum commit. ${texto}`);
  }

  await git(destino, 'push', '-u', 'origin', `${branch}:${branch}`);
  await rodar('gh', ['pr', 'create', '--base', projeto.base, '--head', branch,
    '--title', f.titulo, '--body-file', '-'],
  { cwd: destino, entrada: `${texto}\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n` });
  const url = await prAberto(destino, branch);
  if (!url) throw new Error('O push foi feito, mas o PR não apareceu no GitHub.');
  await api('concluir', { id: f.id, pr_url: url });
  log(`PR aberto: ${url}`);
  // Sem --force: se sobrou algo fora do commit, a pasta é mantida.
  await git(projeto.pasta, 'worktree', 'remove', destino).catch(() => log(`Worktree mantido: ${destino}`));
}

/** Execução interrompida (PC desligado, queda de rede): confere no GitHub onde parou. */
async function recuperar(f) {
  const url = projetos[f.projeto] ? await prAberto(projetos[f.projeto].pasta, f.branch) : '';
  if (url) await api('concluir', { id: f.id, pr_url: url });
  else await api('bloquear', { id: f.id, motivo: 'O desenvolvimento foi interrompido antes do PR. ' +
    (f.branch ? `O que foi feito está na branch local ${f.branch}. ` : '') + 'Reenvie para começar de novo.' });
  log(`Recuperada: "${f.titulo}"`);
}

async function ciclo() {
  const { feature, orfas } = await api('proxima', { projetos: Object.keys(projetos) });
  for (const f of orfas) await recuperar(f);
  if (!feature) return orfas.length > 0;
  try {
    await desenvolver(feature);
  } catch (e) {
    log(`Bloqueada: "${feature.titulo}": ${e.message}`);
    await api('bloquear', { id: feature.id, motivo: e.message });
  }
  return true;
}

function travar() {
  const arquivo = path.join(dados, 'worker.lock');
  try {
    process.kill(Number(fs.readFileSync(arquivo, 'utf8')), 0);
    console.error('O worker já está rodando.');
    process.exit(1);
  } catch { /* sem trava, ou o processo dela já acabou */ }
  fs.writeFileSync(arquivo, String(process.pid));
  process.on('exit', () => fs.rmSync(arquivo, { force: true }));
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));
}

if (process.argv.includes('--verificar')) {
  await api('projetos', { projetos: Object.keys(projetos) });
  const { features } = await api('listar');
  log(`Conexão ok. ${features.length} feature(s) no banco; projetos: ${Object.keys(projetos).join(', ')}`);
} else {
  travar();
  const umaVez = process.argv.includes('--uma-vez');
  let publicado = false;
  log(`Lendo a fila a cada ${config.intervaloSegundos}s. Ctrl+C para parar.`);
  do {
    let trabalhou = false;
    try {
      if (!publicado) { await api('projetos', { projetos: Object.keys(projetos) }); publicado = true; }
      trabalhou = await ciclo();
    } catch (e) {
      log('Erro:', e.message);
      if (umaVez) process.exitCode = 1;
    }
    if (!umaVez && !trabalhou) await pausa(config.intervaloSegundos * 1000);
  } while (!umaVez);
}
