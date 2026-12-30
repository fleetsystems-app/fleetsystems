# 🚚 FleetSystems

Mini apps que leem os arquivos exportados do SPX e mostram o que importa na operação. Os arquivos são lidos no navegador: nada deles é enviado nem salvo. O Block Monitor lê a lista de ofensores em uma planilha do Google, com o login de quem usa.

**Abrir:** <https://fleetsystems-app.github.io/fleetsystems/>

| Mini app | O que mostra |
|---|---|
| **Block Monitor** | Ofensores escalados, operação do dia e evolução dos resultados |
| **Atrasos** | Ofensores de atraso escalados, ranking por minutos, reutilização e fantasmas na fila |

**Autor:** Gilberto Oliveira (`LRN-04`)

## Usar

* **Como página:** abra o endereço acima.
* **Como favorito, sobre o SPX:** siga o [passo a passo](https://fleetsystems-app.github.io/fleetsystems/instalar.html).
* **Ajuda:** botão **?** no topo da janela.

## Estrutura

```text
fleetsystems/
├── index.html         # Página que abre o FleetSystems
├── instalar.html      # Passo a passo do favorito
├── script.js          # Janela, menu, tema, ajuda e lista de mini apps
├── comum.js           # Leitura de CSV e ZIP, datas, tabelas e gráficos
├── style.css          # Visual de todos os mini apps
├── miniapps/          # Uma pasta por mini app
└── docs/              # Guia para IA e histórico de versões
```

`tests/<mini app>/exemplos/` e `docs/context/` ficam só no computador do autor.

## Criar um mini app

1. Crie `miniapps/<nome>/<nome>.js`, seguindo o modelo do Block Monitor.
2. Acrescente o arquivo à lista `ARQUIVOS`, no `script.js`.

## Origem

O projeto começou no repositório [BLOCK_MONITOR](https://github.com/gilsilva20629/BLOCK_MONITOR), que guarda o histórico antigo e o monitor em Python.
