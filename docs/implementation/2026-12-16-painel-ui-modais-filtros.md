# Painel `/ui`: modais, filtros, paginação e tema escuro

Spec: [`docs/specs/2026-12-16-painel-ui-modais-filtros.md`](../specs/2026-12-16-painel-ui-modais-filtros.md)

## O que mudou

Só `src/ui/public/index.html`. Nenhuma rota, DTO ou guard foi alterado.

- `RESOURCES` mantém `base`, `auth`, `createFields` e `updateFields` como antes e ganha `filters`, `paged`,
  `canView`, `detailOnly` e os títulos dos modais.
- Os registros carregados ficam fora do estado reativo do Alpine (`raw`); `refresh()` aplica busca, filtros,
  ordenação e página, e publica só as linhas visíveis.
- `fetchList()` lê os recursos `paged` em lotes de `limit=200`. A resposta não traz o total, por isso o
  painel mostra `1000+` quando para no teto.
- `clearWarning` num campo `clearable` mostra o efeito de limpá-lo e exige confirmação ao salvar. É a única
  mudança no que vai ao backend: `id_ambiente` e `data_expiracao` em branco agora seguem como `null`.
- Fuso: `formatDate`, `zoneOffset`, `toZonedInput` e `fromZonedInput` usam só `Intl`. Trocar o fuso refaz o
  texto de busca, porque a busca alcança a data como ela aparece na tela.
- Altura da tabela: `watchTable()` observa o conteúdo com `ResizeObserver` e escreve a altura em `#table-box`,
  que tem a transição. Na troca de aba, `tab` (aba marcada) muda na hora e `active` (recurso na tela) só depois
  de a tabela fechar; `tabSeq` descarta cliques intermediários.
- Realce da aba: um único `.tab-highlight`, posicionado por `moveTabHighlight()`; em tela estreita a faixa de
  abas rola até a escolhida.
- Barras de rolagem: `::-webkit-scrollbar` onde existe e `scrollbar-color` nos demais (Firefox).
- Trava de rolagem com modal aberto: só CSS, `:root:has(dialog[open])`, então vale para qualquer forma de
  fechar (botão, Esc, código). `scrollbar-gutter: stable` evita que a página pule de largura.
- Degradê da rolagem horizontal: `watchEdges()` marca `data-left`/`data-right` em cada `.edges`, e uma máscara
  CSS faz o resto. Na tabela, com a coluna de ações fixa, o degradê da direita nasce nela
  (`.actions::before`).
- Linhas em cascata: animação CSS na inserção do `<tr>`. Como as linhas têm chave, só as novas animam.
- Modais: fade só em CSS (`@starting-style` e `allow-discrete`); navegador sem suporte abre e fecha sem fade. O
  estado do modal é refeito ao abrir, não ao fechar, para o conteúdo não piscar durante a saída.
- `whileBusy()` marca a ação por recurso e linha; é o que liga o spinner e barra o clique repetido.
- Ícones: `<symbol>` no topo do `<body>`; o de cada aba vem de `icon` em `RESOURCES`.
- Pico CSS 2.1.1 e Alpine 3.17.6 fixados com SRI. As URLs anteriores (`@2` e `@3`) já resolviam para essas
  mesmas versões.

## Defeitos corrigidos no caminho

- **Campos opcionais eram exigidos pelo navegador.** `:required="f.required && …"` resultava em `undefined`,
  que o Alpine trata como `true`. Não dava para criar inbox sem `waba_id`, nem para limpá-lo.
- **`data_expiracao` mudava a cada edição.** O valor UTC ia para um campo de horário local e era reconvertido
  ao salvar: em UTC-3, cada gravação somava 3 horas. Agora o campo mostra o horário no fuso indicado, e a
  data intocada volta idêntica.
- **Mensagens de sucesso não apareciam:** a recarga da lista as apagava. Agora usam o toast.
- **Só 50 registros** de Mensagens Mortas e Erros da Meta eram exibidos, sem aviso.

## Limites conhecidos

- O painel só reconhece como data os campos de `DATE_KEYS` (`data`, `data_expiracao`). Data nova na resposta
  precisa entrar ali e em `filters`.
- Criar redirecionamento sem data faz o backend expirá-lo em 15 minutos; o formulário agora avisa.

## Testes

`src/ui/ui-painel-contrato.spec.ts` executa o script da página contra os controllers, o `ValidationPipe` e os
DTOs reais, com os serviços substituídos por dublês.
