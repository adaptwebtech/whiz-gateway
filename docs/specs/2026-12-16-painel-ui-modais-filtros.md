# Painel `/ui`: modais, filtros, paginação e tema escuro

## 1. Context

O painel (`src/ui/public/index.html`) edita registros num formulário fixo acima da tabela, lista tudo
de uma vez, sem busca, e só tem tema claro. Além disso, `GET /dead-letter` e `GET /meta-error-logs`
devolvem **50 registros por padrão**: o painel mostrava só esses 50, sem avisar que havia mais.

## 2. Scope

**In:** somente `src/ui/public/index.html` (mais testes e documentação).

**Out:** qualquer rota, DTO, guard ou formato de resposta. O contrato com o backend não muda.

## 3. Regras

- **Create/Update em modal** para os recursos que têm esses endpoints:

  | Recurso | Criar | Editar | Outro modal |
  |---|---|---|---|
  | Ambientes, Inboxes, Flow Callbacks, Redirecionamentos | sim | sim | — |
  | Chaves de API | sim | não há `PATCH` | chave criada, exibida uma vez |
  | Mensagens Mortas | não há `POST` | não há `PATCH` | detalhe, com reenviar e excluir |
  | Erros da Meta | não há `POST` | não há `PATCH` | detalhe, somente leitura |

- **Busca, filtros, ordenação e paginação são feitos no navegador**, sobre os registros carregados.
- `dead-letter` e `meta-error-logs` são lidos em lotes de `limit=200` (máximo do DTO) com `offset`, até
  1000 registros. Havendo mais, o total aparece como `1000+` e o botão "Carregar mais" busca outros 1000.
- **Lembrar credenciais:** marcado grava no `localStorage`; desmarcado, no `sessionStorage` (some ao
  fechar a aba) e apaga o que havia no `localStorage`. A chave `whizGwCreds` e seu formato não mudam.
- **Tema:** automático (segue o sistema), claro ou escuro; a escolha fica no `localStorage`.
- **Limpar campos do redirecionamento:** `id_ambiente` e `data_expiracao` em branco na edição vão como `null`.
  Sem ambiente, ele recebe os webhooks de todos; sem data, nunca expira. O formulário avisa no campo e pede
  confirmação ao salvar.
- **Fuso horário:** toda lista com data tem filtro de data e hora e seletor de fuso. O fuso vale para a
  exibição, o filtro, a busca e o formulário; continua ao trocar de aba e volta ao do navegador com "Limpar
  filtros" ou ao recarregar a página. Relógio = horário do navegador; globo = fuso escolhido; a dica de ambos
  traz o fuso e o valor original. O detalhe da linha mostra o horário ajustado e o original.
- **Expirado:** redirecionamento com `data_expiracao` menor ou igual a agora recebe o selo "Expirado", na
  lista e no detalhe. É a regra do backend, que só despacha com `data_expiracao > agora`.
- **Carregamento:** a primeira carga e a troca de aba mostram um esqueleto; recarregar mantém as linhas. O
  botão da ação em andamento mostra um spinner e ignora novos cliques.
- **Transições:** a altura da tabela acompanha o conteúdo; ao trocar de aba ela fecha, abre com o esqueleto e
  cresce com os dados. O realce da aba desliza até a escolhida. Modais abrem e fecham com fade. Tudo é desligado com `prefers-reduced-motion`.
- **Rolagem:** modal aberto trava a rolagem da página, que volta ao fechar. Na rolagem horizontal (tabela e
  abas), o lado que ainda tem conteúdo some em degradê.
- **Pico CSS** fixado em `2.1.1`, última versão publicada (repositório arquivado), com SRI.

## 4. Acceptance criteria

- **AC-1** Given cada recurso com criação, When o formulário é enviado, Then método, rota e corpo são os
  mesmos de antes e passam pelo `ValidationPipe` real (`whitelist` + `forbidNonWhitelisted`).
- **AC-2** Given cada recurso com edição, When salvo, Then idem para o `PATCH`; campo em branco é omitido,
  exceto os `clearable` (`waba_id` e os dois do redirecionamento), que vão como `null`.
- **AC-3** Given um redirecionamento, When salvo sem tocar na data, Then `data_expiracao` volta idêntica.
  When a data é alterada, Then o horário digitado é interpretado no fuso escolhido, ou no do navegador.
- **AC-4** Given excluir, reenviar e testar, Then método e rota são os mesmos de antes.
- **AC-5** Given as credenciais, Then os headers são `Authorization: Bearer` e `x-api-key`.
- **AC-6** Given mais de 200 registros num recurso paginado, Then todos são carregados até o teto, e acima
  dele o painel avisa que o total é parcial.
- **AC-7** Given busca, filtro e ordenação, When aplicados e depois limpos, Then a lista volta ao original.
- **AC-8** Given um número de itens por página, Then a paginação e o "X–Y de Z" refletem esse número.
- **AC-9** Given "lembrar" marcado ou não, Then as credenciais ficam no storage correspondente.
- **AC-10** Given os DTOs de criação e edição, Then os campos do painel são exatamente os do DTO.
- **AC-11** Given um redirecionamento com ambiente e data, When os campos são apagados e salvos, Then o painel
  avisa o efeito de cada um, envia `null` se confirmado e nada se recusado.
- **AC-12** Given um fuso escolhido, Then exibição, filtro, busca e formulário usam esse fuso, com o
  deslocamento vigente na própria data (horário de verão), e o valor original continua visível.
- **AC-13** Given um redirecionamento, When `data_expiracao` é menor ou igual a agora, Then ele aparece como
  expirado; sem data, ou com data futura, não.
- **AC-14** Given salvar, excluir ou reenviar em andamento, Then o botão indica carregamento, um segundo clique
  não repete a requisição, e o estado é desfeito também em caso de erro.
