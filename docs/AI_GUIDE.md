# Guia para assistentes de IA

## Colaboração

1. Converse primeiro. Não faça o que não foi pedido.
2. Explique de forma direta e pouco técnica.
3. Não mude o que já funciona. Mudança grande vira versão candidata separada.
4. Avise quando um pedido aumentar o escopo. Diga o custo e recomende.

## Segurança

1. O repositório é público. Nunca inclua senhas, e-mails reais, identificador de planilha ou dados de motoristas e ATs.
2. Os arquivos em `tests/` são reais e ficam fora do Git.
3. Nada sai do navegador. Só o tema, a marca de aviso visto e o modo códigos são guardados.
4. Dados dos arquivos entram na tela só por `textContent`, nunca por `innerHTML`.

## Código

1. Só HTML, CSS e JavaScript puros, sem bibliotecas nem build.
2. `comum.js` não conhece regra de mini app. Explicações dos números são passadas pelo mini app.
3. Cada mini app se registra com `FleetSystems.miniApps.push({ nome, descricao, icone, abrir, tutorial, significados, codigos })`.
4. `abrir(painel, { fundo, conteudo })` monta a tela do mini app dentro de `painel`.
5. IDs e classes usam o prefixo `fs-`, para não bater com o portal.
6. **Códigos dos elementos:** 5 cliques seguidos no crédito do menu mostram na dica o código do elemento (`fs-04`, `bm-12`). O autor usa esses códigos para pedir mudanças. A lista fica em `CODIGOS`, no arquivo de cada parte. Código é fixo e nunca é reaproveitado.
7. O mesmo código precisa abrir como página e como favorito sobre o SPX.

## Regras do Block Monitor

1. Cruze pelo Driver ID, nunca pelo nome.
2. Na dúvida, mostre como não confirmado. Nunca confirme por aproximação.
