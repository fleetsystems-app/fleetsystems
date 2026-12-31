# Changelog

## [Não lançado]

* Mini app **Atrasos**, pelos minutos de atraso contra a onda da Rua:
  * **Escalados:** cartões dos 10 maiores ofensores da 1ª viagem que estão convocados.
  * **Ranking:** 1ª viagem ou todas, equipe parada por falta de motorista e início real de cada turno.
  * **Reutilização:** quem carrega de manhã e volta à tarde.
  * **Fantasmas:** quem entra na fila e não carrega, ou não está pronto quando é chamado.
  * **Período:** um filtro só para todas as abas, com todos os dias dos arquivos. Um aviso mostra os dias que faltam em cada um, e os ofensores escalados seguem o período.
* **Block Monitor:** a lista de ofensores é lida direto da planilha do Google, com a data da última atualização. O CSV da `top_10` deixou de existir.
* **Block Monitor:** lembrete na área de importar para exportar as ATs pela data de criação. Pela data de entrega, o SPX exporta só parte delas.
* Arquivo errado não trava mais a importação: os certos seguem e ele aparece como ignorado.
* Menu lateral pode ser recolhido, "Todas" virou "Apps" e os mini apps têm ícones novos.
* Área de importar mostra o nome e as colunas de cada arquivo esperado, e marca o que já foi solto.
* Arquivos são reconhecidos pelas colunas também dentro do ZIP.

* Modo códigos: mostra na dica o código fixo de cada elemento. Fica desligado por padrão.
* Corrigido: o diagnóstico voltou a indicar o arquivo e a linha do erro.

## [V0.2] - 2026-12-25

* Projeto movido do BLOCK_MONITOR para um repositório próprio. O Block Monitor passa a ser um mini app, sem mudança no que ele faz.
* O FleetSystems agora também abre como página comum, além do favorito.
* Código separado em janela (`script.js`), peças comuns (`comum.js`) e mini apps (`miniapps/`).
