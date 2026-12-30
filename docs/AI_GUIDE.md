# Guia para assistentes de IA

## Colaboração

1. Converse primeiro. Não faça o que não foi pedido.
2. Explique de forma direta e pouco técnica.
3. Não mude o que já funciona. Mudança grande vira versão candidata separada.
4. Avise quando um pedido aumentar o escopo. Diga o custo e recomende.

## Segurança

1. O repositório é público. Nunca inclua senhas, e-mails reais, chave secreta ou dados de motoristas e ATs. Exceção decidida pelo autor: o identificador da planilha de ofensores e o ID do cliente do Google ficam no `block-monitor.js`. Quem protege a planilha é o compartilhamento dela.
2. Os arquivos em `tests/` são reais e ficam fora do Git.
3. Nada dos arquivos sai do navegador. Única comunicação externa: o Block Monitor lê a planilha de ofensores no Google, só leitura, com o login de quem usa. O acesso fica só na memória. Só o tema, o menu recolhido, a marca de aviso visto e o modo códigos são guardados.
4. Dados dos arquivos entram na tela só por `textContent`, nunca por `innerHTML`.

## Código

1. Só HTML, CSS e JavaScript puros, sem bibliotecas nem build. Exceção: o login oficial do Google, carregado no clique em Conectar ao Google.
2. `comum.js` não conhece regra de mini app. Explicações dos números são passadas pelo mini app.
3. Cada mini app se registra com `FleetSystems.miniApps.push({ nome, descricao, cores, icone, abrir, tutorial, significados, codigos })`.
4. `abrir(painel, { fundo, conteudo })` monta a tela do mini app dentro de `painel`.
5. A área de importar é uma só: `areaDeArquivos`, no `comum.js`. O mini app informa `esperados`, `reconhecer` e `processar`. Reconheça o arquivo pelas colunas, nunca pelo nome. Arquivo errado é ignorado, com aviso, e não trava os certos.
6. IDs e classes usam o prefixo `fs-`, para não bater com o portal.
7. **Códigos dos elementos:** 5 cliques seguidos no crédito do menu mostram na dica o código do elemento (`fs-04`, `bm-12`). O autor usa esses códigos para pedir mudanças. A lista fica em `CODIGOS`, no arquivo de cada parte. Código é fixo e nunca é reaproveitado.
8. O mesmo código precisa abrir como página e como favorito sobre o SPX.

## Regras do Atrasos

1. Atraso é a chegada na fila (`Create`) menos o horário da onda da Rua. Adiantado conta zero.
2. Manhã: Rua A 04:45 e as seguintes de 20 em 20 minutos. Tarde: a primeira Rua completa às 09:30, junto com o resto da manhã.
3. Se a operação começou tarde com motorista esperando, as ondas do turno andam o mesmo tanto. Sem ninguém esperando, não andam.
4. Rota sem chegada é não confirmada, nunca atraso ou falta.
5. Reutilização é quem foi convocado de manhã e à tarde no mesmo dia. Só a viagem da tarde conta como reutilização.
6. Ofensor é um dos 10 primeiros do ranking da 1ª viagem.
7. Fantasma: entrou na fila, foi chamado ou removido e não carregou mais no dia. Ausente: perdeu a mesa depois de chamado e carregou depois.

## Regras do Block Monitor

1. Cruze pelo Driver ID, nunca pelo nome.
2. Na dúvida, mostre como não confirmado. Nunca confirme por aproximação.
3. A lista de ofensores vem só da aba `top_10` no Google, nunca de CSV. Sem ela, mostre "Ofensores não verificados", nunca "Nenhum ofensor".
4. Última atualização dos ofensores é o último dia da coluna A da aba `ETL_1`.
