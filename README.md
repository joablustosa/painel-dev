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
2. Em Configurações do projeto > Propriedades do script, crie `USUARIO` e `SENHA` com o login que você vai usar no app.
3. No editor, selecione a função `configurar` e clique em Executar. Autorize o acesso ao Drive. A senha vira um hash e a chave do worker aparece no registro de execução.
4. Implantar > Nova implantação > App da Web. Executar como: **eu**. Quem pode acessar: **qualquer pessoa**. Copie o link que termina em `/exec`.

Para trocar a senha, crie `SENHA` de novo e rode `configurar`: os aparelhos conectados precisam entrar outra vez.

Ao mudar o `Code.gs`, use Gerenciar implantações > Editar > Nova versão, para manter o mesmo link.

**2. Worker**
1. Copie `worker/config.exemplo.json` para `worker/config.json` e preencha o link e a chave.
2. Copie `worker/projetos.exemplo.json` para `worker/projetos.json` e liste os repositórios em que o Claude pode mexer.
3. Teste com `node worker/worker.mjs --verificar` e inicie com `npm run worker`.

**3. App**
Hospede a pasta `docs/` em HTTPS (por exemplo, GitHub Pages). Ela não contém link, usuário nem senha. No celular, instale, abra pelo ícone e entre com usuário, senha e, só na primeira vez, o link da API.

## Segurança

- Quem tem o login ou a chave do worker consegue pedir código ao Claude no seu PC. Use uma senha longa. Se a chave vazar, rode `trocarChave` no Apps Script.
- Cinco senhas erradas bloqueiam novas entradas por 15 minutos. Cada acesso vale 90 dias.
- O worker só mexe nos repositórios de `projetos.json`, sempre em branch própria. Nunca faz merge.
- O Claude roda no modo de permissão `auto`, sem conectores MCP e com `git push` e `gh` negados. O worker faz o push e abre o PR.

## Desenvolvimento

`npm run dev` abre o app em http://localhost:4173 com um banco local. `npm test` roda os testes. `node tests/pwa.mjs` confere a instalação num Chrome real.
