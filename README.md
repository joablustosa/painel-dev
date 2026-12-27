# Painel Dev

App de celular (PWA) para cadastrar features que o Claude desenvolve sozinho. O banco é o arquivo `painel-dev-features.json` no seu Google Drive.

```
celular (docs/) ──► Apps Script (apps-script/) ──► JSON no Drive
                          ▲
     worker no PC (worker/) ──► claude -p num git worktree ──► push + PR
```

| Status | Quem muda | Quando |
|---|---|---|
| Novo | app | ao cadastrar ou reenviar |
| Em progresso | worker | ao reservar a feature |
| Finalizado em PR | worker | depois que o GitHub confirma o PR aberto |
| Bloqueado | worker | quando não deu para concluir; o motivo aparece no app |

## Configurar

**1. Drive e API**
1. Abra https://script.google.com, crie um projeto e cole `apps-script/Code.gs`.
2. Selecione a função `configurar` e clique em Executar. Autorize o acesso ao Drive. A chave aparece no registro de execução.
3. Implantar > Nova implantação > App da Web. Executar como: **eu**. Quem pode acessar: **qualquer pessoa**. Copie o link que termina em `/exec`.

Ao mudar o `Code.gs`, use Gerenciar implantações > Editar > Nova versão, para manter o mesmo link.

**2. Worker**
1. Copie `worker/config.exemplo.json` para `worker/config.json` e preencha o link e a chave.
2. Copie `worker/projetos.exemplo.json` para `worker/projetos.json` e liste os repositórios em que o Claude pode mexer.
3. Teste com `node worker/worker.mjs --verificar` e inicie com `npm run worker`.

**3. App**
Hospede a pasta `docs/` em HTTPS (por exemplo, GitHub Pages). Ela não contém link nem chave. No celular, instale, abra pelo ícone e cole o link e a chave.

## Segurança

- Quem tem a chave consegue pedir código ao Claude no seu PC. Não a compartilhe. Se vazar, rode `trocarChave` no Apps Script.
- O worker só mexe nos repositórios de `projetos.json`, sempre em branch própria. Nunca faz merge.
- O Claude roda no modo de permissão `auto`, sem conectores MCP e com `git push` e `gh` negados. O worker faz o push e abre o PR.

## Desenvolvimento

`npm run dev` abre o app em http://localhost:4173 com um banco local. `npm test` roda os testes. `node tests/pwa.mjs` confere a instalação num Chrome real.
