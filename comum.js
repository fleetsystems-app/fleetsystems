// Peças usadas por todos os mini apps: leitura de CSV e ZIP, datas, tabelas e gráficos.
// Nada aqui conhece as regras de um mini app.
(function () {
  // ---------------------------------------------------------------- leitura

  // Erro previsto, com texto para o usuário. "tecnico" vai para o diagnóstico e
  // nunca leva nome de arquivo nem dado do SPX
  class Falha extends Error {
    constructor(texto, tecnico = texto) {
      super(texto);
      this.tecnico = tecnico;
    }
  }

  const ehZip = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b;

  function decodificar(bytes) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (erro) {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  }

  async function lerBytes(arquivo) {
    try {
      return new Uint8Array(await arquivo.arrayBuffer());
    } catch (erro) {
      throw new Falha("não foi possível ler. Escolha o arquivo de novo.");
    }
  }

  const estragado = () => new Falha("o ZIP está incompleto ou danificado.");

  // Devolve os CSV de dentro de um ZIP, ainda compactados
  function abrirZip(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    try {
      // O índice do ZIP fica no fim do arquivo
      let fim = bytes.length - 22;
      while (fim >= 0 && v.getUint32(fim, true) !== 0x06054b50) fim--;
      if (fim < 0) throw estragado();
      const total = v.getUint16(fim + 10, true);
      let pos = v.getUint32(fim + 16, true);
      if (total === 0xffff || pos === 0xffffffff) throw new Falha("o ZIP é grande demais. Extraia e escolha os CSV.");

      const csvs = [];
      for (let i = 0; i < total; i++) {
        if (v.getUint32(pos, true) !== 0x02014b50) throw estragado();
        const senha = v.getUint16(pos + 8, true) & 1;
        const metodo = v.getUint16(pos + 10, true);
        const data = v.getUint32(pos + 12, true); // hora e dia; número maior = mais recente
        const compactado = v.getUint32(pos + 20, true);
        const tamanho = v.getUint32(pos + 24, true);
        const tamanhoNome = v.getUint16(pos + 28, true);
        const local = v.getUint32(pos + 42, true);
        const nome = decodificar(bytes.subarray(pos + 46, pos + 46 + tamanhoNome));
        pos += 46 + tamanhoNome + v.getUint16(pos + 30, true) + v.getUint16(pos + 32, true);

        if (nome.startsWith("__MACOSX/")) continue;
        if (/\.(zip|rar|7z|xlsx?)$/i.test(nome)) throw new Falha(`dentro do ZIP há um arquivo que não é CSV (${nome}).`, "dentro do ZIP há um arquivo que não é CSV.");
        if (!/\.csv$/i.test(nome)) continue;
        if (senha) throw new Falha("o ZIP tem senha. Extraia e escolha os CSV.");
        if (metodo !== 0 && metodo !== 8) throw new Falha("o ZIP usa uma compactação não suportada. Extraia e escolha os CSV.");

        if (v.getUint32(local, true) !== 0x04034b50) throw estragado();
        const inicio = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        const conteudo = bytes.subarray(inicio, inicio + compactado);
        if (conteudo.length !== compactado) throw estragado();
        csvs.push({ nome, data, tamanho, compactado: metodo === 8, blob: new Blob([conteudo]) });
      }
      if (!csvs.length) throw new Falha("não há CSV dentro. Escolha um CSV ou um ZIP com CSV.");
      return csvs;
    } catch (erro) {
      throw erro instanceof Falha ? erro : estragado();
    }
  }

  class Cancelado extends Error {}

  // Devolve a vez para a tela, que assim consegue mexer a barra e o Cancelar.
  // setTimeout não serve: fica muito lento quando o usuário muda de aba
  const respirar = () => new Promise((ok) => {
    const canal = new MessageChannel();
    canal.port1.onmessage = () => { canal.port1.close(); ok(); };
    canal.port2.postMessage(0);
  });

  // Lê um CSV em pedaços de qualquer tamanho, respeitando textos entre aspas.
  // "campos" liga um apelido ao título da coluna; as outras colunas são ignoradas.
  // Chama aoLer(item) a cada linha. A falta de uma coluna em "opcionais" não é erro
  function leitorCsv(campos, aoLer, opcionais = []) {
    let separador = 0, comeco = "";      // até achar o separador na primeira linha
    let apelidos = null, maior = 0;      // apelido de cada coluna, depois do cabeçalho
    let titulos = [], item = {}, coluna = 0, numero = 1;
    let campo = "", novo = true, temTexto = false;
    let aspas = false, aspaPendente = false;

    function juntar(trecho) {
      if (!trecho) return;
      novo = false;
      if (!temTexto) temTexto = trecho.trim() !== "";
      if (!apelidos || apelidos[coluna]) campo += trecho;
    }
    function fecharCampo() {
      if (!apelidos) titulos.push(campo);
      else if (apelidos[coluna]) item[apelidos[coluna]] = campo.trim();
      campo = ""; novo = true; coluna++;
    }
    function lerCabecalho() {
      const nomes = titulos.map((t) => t.trim().replace(/\s+/g, " ").replace(/:$/, "").toLowerCase());
      apelidos = [];
      for (const [apelido, aceitos] of Object.entries(campos)) {
        const achados = nomes.flatMap((t, i) => (aceitos.includes(t) ? [i] : []));
        if (!achados.length && opcionais.includes(apelido)) continue;
        if (achados.length !== 1) {
          throw new Falha(`a coluna "${aceitos[0]}" está ausente ou repetida. Confira se escolheu o arquivo certo.`);
        }
        apelidos[achados[0]] = apelido;
        maior = Math.max(maior, achados[0]);
      }
    }
    function fecharLinha() {
      fecharCampo();
      if (!apelidos) lerCabecalho();
      else if (temTexto) {
        if (coluna <= maior) throw new Falha(`a linha ${numero} está incompleta.`);
        aoLer(item);
      }
      item = {}; coluna = 0; temTexto = false; numero++;
    }
    function ler(t) {
      let i = 0, de = 0; // de: onde começa o trecho ainda não guardado
      while (i < t.length) {
        if (aspaPendente) { // aspas dentro de aspas: duas seguidas valem uma, uma só fecha
          aspaPendente = false;
          if (t[i] === '"') { juntar('"'); i++; } else aspas = false;
          de = i;
        } else if (aspas) {
          const fim = t.indexOf('"', i);
          juntar(t.slice(i, fim < 0 ? t.length : fim));
          i = de = fim < 0 ? t.length : fim + 1;
          aspaPendente = fim >= 0;
        } else {
          const c = t.charCodeAt(i);
          if (c === separador) { juntar(t.slice(de, i)); fecharCampo(); de = ++i; }
          else if (c === 10) { juntar(t.slice(de, i)); fecharLinha(); de = ++i; }
          else if (c === 13) { juntar(t.slice(de, i)); de = ++i; }
          else if (c === 34 && novo && de === i) { aspas = true; de = ++i; }
          else i++;
        }
      }
      juntar(t.slice(de));
    }
    function acharSeparador() {
      const primeira = comeco.split("\n", 1)[0];
      separador = [",", ";", "\t"].sort(
        (a, b) => primeira.split(b).length - primeira.split(a).length)[0].charCodeAt(0);
      ler(comeco);
      comeco = "";
    }
    return {
      receber(trecho) {
        if (separador) return ler(trecho);
        comeco += trecho;
        if (trecho.includes("\n")) acharSeparador();
      },
      terminar() {
        if (!separador) acharSeparador();
        if (aspas && !aspaPendente) throw new Falha("o CSV está incompleto (aspas sem fechamento).");
        if (!apelidos || coluna || temTexto || !novo) fecharLinha();
      },
    };
  }

  // Lê um CSV aos poucos. Na memória fica só o que o mini app guarda, nunca o arquivo inteiro
  async function lerParte(parte, criarLeitor, avancar, cancelado) {
    // Se não for UTF-8, começa de novo como windows-1252
    for (const codificacao of ["utf-8", "windows-1252"]) {
      const texto = new TextDecoder(codificacao, { fatal: codificacao === "utf-8" });
      const itens = new Map();
      const leitor = criarLeitor(itens);
      let lidos = 0, saidos = 0, pausa = performance.now(), outraCodificacao = false;

      let fluxo = parte.blob.stream().pipeThrough(new TransformStream({
        transform(pedaco, saida) { lidos += pedaco.length; saida.enqueue(pedaco); },
      }));
      if (parte.compactado) fluxo = fluxo.pipeThrough(new DecompressionStream("deflate-raw"));
      const fonte = fluxo.getReader();
      try {
        for (;;) {
          let pedaco;
          try {
            pedaco = await fonte.read();
          } catch (erro) {
            throw parte.nome ? estragado() : new Falha("não foi possível ler. Escolha o arquivo de novo.");
          }
          if (cancelado()) throw new Cancelado();
          let trecho;
          try {
            trecho = pedaco.done ? texto.decode() : texto.decode(pedaco.value, { stream: true });
          } catch (erro) {
            outraCodificacao = true;
            break;
          }
          leitor.receber(trecho);
          if (pedaco.done) break;
          saidos += pedaco.value.length;
          if (performance.now() - pausa > 40) {
            avancar(lidos);
            await respirar();
            pausa = performance.now();
          }
        }
      } finally {
        fonte.cancel().catch(() => {});
      }
      if (outraCodificacao) continue;
      if (saidos !== parte.tamanho) throw parte.nome ? estragado() : new Falha("não foi possível ler inteiro. Escolha o arquivo de novo.");
      leitor.terminar();
      return itens;
    }
  }

  // Junta os itens de todos os arquivos de um tipo. Lê do mais recente para o mais
  // antigo e fica com a primeira ocorrência, então vale o arquivo mais recente.
  // criarLeitor(itens) devolve um leitorCsv que guarda cada item no Map, por chave.
  // progresso(fração, número do arquivo, total de arquivos)
  async function lerArquivos(arquivos, { criarLeitor, rotulo, vazio }, progresso, cancelado) {
    const ordem = [...arquivos].sort((a, b) => b.lastModified - a.lastModified);
    const total = ordem.reduce((soma, f) => soma + f.size, 0) || 1;
    const itens = new Map();
    let csvs = 0, repetidas = 0, anteriores = 0, maior = 0;
    for (const [i, arquivo] of ordem.entries()) {
      let feitos = 0;
      const avancar = (lidos) => {
        maior = Math.max(maior, (anteriores + Math.min(feitos + lidos, arquivo.size)) / total);
        progresso(maior, i + 1, ordem.length);
      };
      avancar(0);
      try {
        const partes = ehZip(await lerBytes(arquivo.slice(0, 4)))
          ? abrirZip(await lerBytes(arquivo))
          : [{ nome: "", data: 0, tamanho: arquivo.size, compactado: false, blob: arquivo }];
        partes.sort((a, b) => b.data - a.data);
        for (const parte of partes) {
          let lidas;
          try {
            lidas = await lerParte(parte, criarLeitor, avancar, cancelado);
          } catch (e) {
            if (e instanceof Falha && parte.nome) e.message = `${parte.nome}: ${e.message}`;
            throw e;
          }
          feitos += parte.blob.size;
          csvs++;
          for (const [chave, item] of lidas) {
            if (itens.has(chave)) repetidas++;
            else itens.set(chave, item);
          }
        }
      } catch (e) {
        if (e instanceof Falha) e.message = `${rotulo} (${arquivo.name}): ${e.message}`;
        throw e;
      }
      anteriores += arquivo.size;
    }
    // O SPX pode mandar um CSV só com o cabeçalho junto com os outros
    if (!itens.size) throw new Falha(`${rotulo}: ${vazio}`);
    return { itens: [...itens.values()], csvs, repetidas, ordem };
  }

  // Títulos das colunas, em minúsculas, para descobrir de que tipo é o arquivo.
  // Em um ZIP, olha o primeiro CSV de dentro
  async function lerTitulos(arquivo) {
    let blob = arquivo;
    const zip = ehZip(await lerBytes(arquivo.slice(0, 4)));
    if (zip) {
      const [csv] = abrirZip(await lerBytes(arquivo));
      blob = csv.compactado ? { stream: () => csv.blob.stream().pipeThrough(new DecompressionStream("deflate-raw")) } : csv.blob;
    }
    const fonte = blob.stream().getReader();
    const pedacos = [];
    let tamanho = 0;
    try {
      while (tamanho < 4096) {
        const { done, value } = await fonte.read();
        if (done) break;
        pedacos.push(value);
        tamanho += value.length;
      }
    } catch (erro) {
      throw zip ? estragado() : new Falha("não foi possível ler. Escolha o arquivo de novo.");
    } finally {
      fonte.cancel().catch(() => {});
    }
    const primeira = decodificar(new Uint8Array(await new Blob(pedacos).arrayBuffer()).slice(0, 4096)).split(/\r?\n/, 1)[0];
    const separador = [",", ";", "\t"].sort((x, y) => primeira.split(y).length - primeira.split(x).length)[0];
    return { zip, titulos: primeira.split(separador).map((t) => t.replace(/^\ufeff/, "").replace(/^"|"$/g, "").trim().replace(/\s+/g, " ").toLowerCase()) };
  }

  // ---------------------------------------------------------------- datas e textos

  const informado = (valor) => (valor && valor !== "-" ? valor : "Não informado");
  const dataBr = (dia) => `${dia.slice(6)}/${dia.slice(4, 6)}/${dia.slice(0, 4)}`;

  // Datas como texto AAAAMMDD
  const paraData = (dia) => new Date(Date.UTC(+dia.slice(0, 4), +dia.slice(4, 6) - 1, +dia.slice(6)));
  const paraDia = (data) => data.toISOString().slice(0, 10).replace(/-/g, "");
  function somarAoDia(dia, quantos) {
    const data = paraData(dia);
    data.setUTCDate(data.getUTCDate() + quantos);
    return paraDia(data);
  }
  const diaDaSemana = (dia) => (paraData(dia).getUTCDay() + 6) % 7; // segunda = 0

  const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const SEMANA = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

  // Primeiro e último dia do grupo (dia, semana de segunda a domingo ou mês) e o nome dele
  function grupoDoDia(dia, tipo) {
    const curto = (d) => `${d.slice(6)}/${d.slice(4, 6)}`;
    if (tipo === "semana") {
      const inicio = somarAoDia(dia, -diaDaSemana(dia)), fim = somarAoDia(inicio, 6);
      return { inicio, fim, rotulo: curto(inicio), nome: `Semana de ${curto(inicio)} a ${dataBr(fim)}` };
    }
    if (tipo === "mes") {
      const inicio = dia.slice(0, 6) + "01";
      const fim = paraDia(new Date(Date.UTC(+dia.slice(0, 4), +dia.slice(4, 6), 0)));
      const rotulo = `${MESES[+dia.slice(4, 6) - 1]}/${dia.slice(2, 4)}`;
      return { inicio, fim, rotulo, nome: rotulo };
    }
    return { inicio: dia, fim: dia, rotulo: curto(dia), nome: `${SEMANA[diaDaSemana(dia)]}, ${dataBr(dia)}` };
  }

  const n = (v) => v.toLocaleString("pt-BR");
  const pct = (a, b) => (a / b).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 0 });
  const pct1 = (a, b) => (b ? (a / b).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 }) : "–");
  const decimal = (v) => (v === null ? "–" : v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }));
  const plural = (q, um, varios) => `${n(q)} ${q === 1 ? um : varios}`;

  // ---------------------------------------------------------------- tela
  // Dados dos arquivos entram na tela só por textContent

  function criar(tag, classe, texto) {
    const el = document.createElement(tag);
    if (classe) el.className = classe;
    if (texto !== undefined) el.textContent = texto;
    return el;
  }

  const semAcento = (v) => String(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  // Tabelas com mais de 10 linhas ganham um campo de busca
  // "significado" devolve a dica do título da coluna
  function tabela(titulos, linhas, significado = () => "") {
    const caixa = criar("div", "fs-tabela");
    const t = criar("table");
    const topo = t.createTHead().insertRow();
    const corpo = t.createTBody();
    const numerica = titulos.map((_, i) => linhas.length > 0 && linhas.every((l) => /^[\d.,%–-]+$/.test(l[i])));
    titulos.forEach((x, i) => topo.appendChild(comDica(criar("th", numerica[i] ? "fs-num" : "", x), significado(x))));
    const prontas = linhas.map((linha) => {
      const tr = corpo.insertRow();
      linha.forEach((v, i) => {
        const td = tr.insertCell();
        td.textContent = v;
        if (numerica[i]) td.className = "fs-num";
      });
      return { tr, texto: semAcento(linha.join(" ")) };
    });
    caixa.appendChild(t);
    if (linhas.length <= 10) return caixa;

    const barra = criar("div", "fs-busca");
    const campo = criar("input");
    campo.type = "search";
    campo.placeholder = "Buscar";
    campo.setAttribute("aria-label", "Buscar na tabela");
    comDica(campo, "Procura em todas as colunas. Pode digitar mais de uma palavra.");
    const conta = criar("span", "fs-discreto");
    conta.setAttribute("role", "status");
    campo.addEventListener("input", () => {
      const palavras = semAcento(campo.value).split(/\s+/).filter(Boolean);
      let achadas = 0;
      for (const { tr, texto } of prontas) {
        tr.hidden = !palavras.every((p) => texto.includes(p));
        if (!tr.hidden) achadas++;
      }
      conta.textContent = palavras.length ? `${achadas} de ${linhas.length}` : "";
    });
    barra.append(campo, conta);
    const tudo = criar("div");
    tudo.append(barra, caixa);
    return tudo;
  }

  // ---------------------------------------------------------------- gráficos

  // Uma dica só para todos os gráficos, presa dentro da janela
  function mostrarDica(alvo, linhas) {
    const janela = document.getElementById("fs-overlay-modal");
    let dica = document.getElementById("fs-dica-grafico");
    if (!dica) {
      dica = criar("div");
      dica.id = "fs-dica-grafico";
      janela.appendChild(dica);
    }
    dica.classList.toggle("fs-frase", linhas.length === 1);
    dica.replaceChildren(...linhas.map((x, i) => criar(i || linhas.length === 1 ? "span" : "strong", "", x)));
    const codigo = window.FleetSystems.codigoDe(alvo); // vazio com o modo códigos desligado
    if (codigo) dica.appendChild(criar("small", "", codigo));
    dica.hidden = false;
    const a = alvo.getBoundingClientRect(), j = janela.getBoundingClientRect(), d = dica.getBoundingClientRect();
    dica.style.left = Math.max(8, Math.min(a.left + a.width / 2 - d.width / 2, j.right - d.width - 8) - j.left) + "px";
    // Acima do elemento ou, se não couber, abaixo
    const acima = a.top - d.height - 6 - j.top;
    dica.style.top = (acima >= 8 ? acima : Math.min(a.bottom + 6 - j.top, j.height - d.height - 8)) + "px";
  }
  function esconderDica() {
    const dica = document.getElementById("fs-dica-grafico");
    if (dica) dica.hidden = true;
  }

  // Fim do eixo em número redondo
  function fimDoEixo(maior) {
    if (!(maior > 0)) return 1;
    const base = 10 ** Math.floor(Math.log10(maior));
    return [1, 2, 4, 5, 10].map((x) => x * base).find((x) => x >= maior * 0.999999);
  }

  // dados: [{ rotulo, valor (ou null), dica: [linhas], parcial }]
  function graficoColunas(titulo, dados, { formato, classe, significado = () => "" }) {
    const caixa = criar("figure", "fs-grafico" + (classe ? " " + classe : ""));
    const cabeca = comDica(criar("figcaption", "", titulo), significado(titulo));
    const maior = Math.max(...dados.map((d) => d.valor || 0));
    const fim = fimDoEixo(maior);
    const plano = criar("div", "fs-plano");
    for (const parte of [1, 0.5, 0]) {
      const linha = criar("div", "fs-grade-linha");
      linha.style.bottom = parte * 100 + "%";
      linha.appendChild(criar("span", "", formato(fim * parte)));
      plano.appendChild(linha);
    }
    const colunas = criar("div", "fs-colunas" + (dados.length > 45 ? " fs-juntas" : ""));
    const eixo = criar("div", "fs-eixo");
    const passo = Math.ceil(dados.length / 8);
    const indiceMaior = maior > 0 ? dados.findIndex((d) => d.valor === maior) : -1;
    const ultimo = dados.length - 1;
    dados.forEach((d, i) => {
      const faixa = criar("div", "fs-coluna" + (d.parcial ? " fs-parcial" : ""));
      const barra = criar("div");
      barra.style.height = ((d.valor || 0) / fim) * 100 + "%";
      // Número só no maior e no último, se não for encostar em outra coluna
      const cabe = i === ultimo && ultimo - indiceMaior > passo && (dados.length <= 8 || d.valor >= dados[i - 1].valor);
      if (d.valor && (i === indiceMaior || cabe)) {
        barra.appendChild(criar("span", "", formato(d.valor)));
      }
      faixa.appendChild(barra);
      faixa.addEventListener("mouseenter", () => mostrarDica(faixa, d.dica));
      faixa.addEventListener("mouseleave", esconderDica);
      colunas.appendChild(faixa);
      const rotulo = criar("div");
      if (i % passo === 0) rotulo.appendChild(criar("span", "", d.rotulo));
      eixo.appendChild(rotulo);
    });
    plano.appendChild(colunas);
    plano.setAttribute("role", "img");
    plano.setAttribute("aria-label", `${titulo}. ` + (maior > 0 ? `Maior: ${formato(maior)}, em ${dados[indiceMaior].rotulo}.` : "Tudo zero."));
    caixa.append(cabeca, plano, eixo);
    return caixa;
  }

  // dados: [{ nome, valor, texto, dica }]
  function graficoBarras(titulo, dados) {
    const caixa = criar("figure", "fs-grafico");
    caixa.appendChild(criar("figcaption", "", titulo));
    const maior = Math.max(...dados.map((d) => d.valor), 1);
    for (const d of dados) {
      const linha = criar("div", "fs-barra-linha");
      const trilho = criar("div", "fs-barra-trilho");
      const barra = criar("div");
      barra.style.width = (d.valor / maior) * 100 + "%";
      trilho.appendChild(barra);
      linha.append(criar("span", "", d.nome), trilho, criar("strong", "", d.texto));
      linha.addEventListener("mouseenter", () => mostrarDica(trilho, d.dica));
      linha.addEventListener("mouseleave", esconderDica);
      caixa.appendChild(linha);
    }
    return caixa;
  }

  // Texto que aparece quando o mouse para 1 segundo sobre o elemento
  function comDica(elemento, texto) {
    if (texto) elemento.dataset.dica = texto;
    return elemento;
  }

  // Tabelas recolhidas. "abertas" lembra quais o usuário abriu ou fechou, para a
  // troca de filtro não mexer nelas
  function fazerSecoes(area, abertas, significado = () => "") {
    for (const caixa of area.querySelectorAll("details")) abertas.set(caixa.dataset.titulo, caixa.open);
    area.replaceChildren();
    esconderDica();
    return (titulo, quantidade, conteudo, comecaAberta = false) => {
      const caixa = criar("details", "fs-secao");
      const cabeca = comDica(criar("summary", "", titulo), significado(titulo) || "Clique para abrir ou fechar a tabela.");
      cabeca.appendChild(criar("span", "fs-contagem", n(quantidade)));
      caixa.append(cabeca, conteudo);
      caixa.dataset.titulo = titulo;
      caixa.open = abertas.has(titulo) ? abertas.get(titulo) : comecaAberta;
      area.appendChild(caixa);
    };
  }

  // Grupo de botões em que só um fica marcado
  function escolhaUnica(rotulo, opcoes, aoEscolher, dicas = {}) {
    const grupo = criar("div", "fs-escolha");
    grupo.setAttribute("role", "group");
    grupo.setAttribute("aria-label", rotulo);
    const botoes = opcoes.map(([valor, texto]) => {
      const botao = criar("button", "", texto);
      botao.type = "button";
      botao.dataset.valor = valor;
      comDica(botao, dicas[valor]);
      botao.addEventListener("click", () => aoEscolher(valor));
      grupo.appendChild(botao);
      return botao;
    });
    return {
      grupo,
      marcar: (valor) => botoes.forEach((b) => {
        b.classList.toggle("fs-ativo", b.dataset.valor === valor);
        b.setAttribute("aria-pressed", b.dataset.valor === valor);
      }),
    };
  }

  // ---------------------------------------------------------------- área de importar

  // Área de importar, igual em todos os mini apps: soltar arquivos, lista do que é
  // esperado, barra de carregamento, erros e diagnóstico.
  // esperados: [{ tipo, rotulo, arquivo, colunas, varios }]
  // reconhecer(arquivo) devolve { tipo } ou { motivo }
  // processar(arquivos por tipo, { etapa, progresso, velha }) devolve { mostrar, dicas }
  function areaDeArquivos(painel, { fundo, conteudo }, { nome, dica: dicaSoltar, chamar, esperados, reconhecer, processar }) {
    painel.innerHTML = `
      <div id="fs-entrada">
        <label id="fs-soltar">
          <input id="fs-arquivos" type="file" accept=".csv,.zip" multiple>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4"/></svg>
          <strong id="fs-chamada"></strong>
        </label>
        <ul id="fs-esperados"></ul>
        <div id="fs-escolhidos"></div>
      </div>
      <div id="fs-ignorados" hidden></div>
      <div id="fs-area">
        <div id="fs-resultado"></div>
        <div id="fs-carga" hidden>
          <strong>Carregando dados, aguarde um pouco!</strong>
          <div id="fs-progresso">
            <div id="fs-trilho" role="progressbar" aria-label="Carregando dados" aria-valuemin="0" aria-valuemax="100"><div></div></div>
            <span id="fs-porcento"></span>
          </div>
          <span id="fs-qual"></span>
          <button id="fs-cancelar" type="button">Cancelar</button>
        </div>
      </div>
    `;
    const area = painel.querySelector("#fs-area");
    const carga = painel.querySelector("#fs-carga");
    const trilho = painel.querySelector("#fs-trilho");
    const entrada = painel.querySelector("#fs-entrada");
    const campo = painel.querySelector("#fs-arquivos");
    const chamada = painel.querySelector("#fs-chamada");
    const escolhidos = painel.querySelector("#fs-escolhidos");
    const ignorados = painel.querySelector("#fs-ignorados");
    const listaEsperados = painel.querySelector("#fs-esperados");
    comDica(painel.querySelector("#fs-soltar"), dicaSoltar);
    const resultado = painel.querySelector("#fs-resultado");
    let itens = []; // { arquivo, tipo } ou { arquivo, motivo }
    let vez = 0; // descarta uma análise que ficou velha
    let naTela = null; // arquivos e dica do resultado que está na tela
    let fila = Promise.resolve();

    let etapa = "", feito = 0; // para o diagnóstico: o que estava sendo feito

    // Só dados técnicos: nada de nome, ID, AT, Agency ou nome de arquivo. A
    // mensagem de um erro inesperado fica de fora porque pode citar um dado
    function diagnostico(erro) {
      const navegador = (navigator.userAgent.match(/(Edg|Chrome|Firefox|Version)\/\d+/) || ["desconhecido"])[0].replace("/", " ");
      const contar = (teste) => itens.filter(teste).length;
      const mega = itens.reduce((soma, i) => soma + i.arquivo.size, 0) / 1048576;
      const linhas = [
        `FleetSystems ${window.FleetSystems.versao} · ${nome} · ${navegador}`,
        `Arquivos: ${itens.length} (${esperados.map((x) => `${x.rotulo} ${contar((i) => i.tipo === x.tipo)}`).join(", ")}, recusados ${contar((i) => !i.tipo)}; ` +
          `ZIP ${contar((i) => /\.zip$/i.test(i.arquivo.name))}) · ${decimal(mega)} MB`,
        `Etapa: ${etapa}${etapa.startsWith("leitura") ? `, ${feito}%` : ""}`,
      ];
      if (erro instanceof Falha) linhas.push(`Erro previsto: ${erro.tecnico}`);
      else {
        linhas.push(`Erro inesperado: ${erro instanceof Error ? erro.constructor.name : "desconhecido"}`);
        // Da pilha, só função, linha e coluna do nosso script
        const pilha = String((erro && erro.stack) || "").split("\n")
          .map((l) => l.match(/^\s*at (?:([\w$.<> ]+) \()?\S*?([\w-]+\.js)[^:\/]*:(\d+):(\d+)\)?$/)).filter(Boolean).slice(0, 5);
        for (const [, funcao, arquivo, linha, coluna] of pilha) linhas.push(`  em ${funcao || "(sem nome)"}, ${arquivo} ${linha}:${coluna}`);
      }
      return linhas.join("\n");
    }

    // Faixa de aviso com o botão Copiar diagnóstico
    function montarAviso(texto, erro) {
      const faixa = criar("div", "fs-faixa fs-atencao");
      faixa.setAttribute("role", "alert");
      faixa.appendChild(criar("strong", "", texto));
      const conteudoCopiado = diagnostico(erro);
      const botao = criar("button", "fs-copiar", "Copiar diagnóstico");
      botao.type = "button";
      const ficou = criar("span");
      ficou.setAttribute("role", "status");
      const previa = criar("pre", "", conteudoCopiado);
      previa.hidden = true;
      botao.addEventListener("click", async () => {
        previa.hidden = false; // mostra exatamente o que foi copiado
        try {
          await navigator.clipboard.writeText(conteudoCopiado);
          ficou.textContent = "Copiado. Só dados técnicos:";
        } catch (falhou) { // o navegador ou o portal não deixou
          getSelection().selectAllChildren(previa);
          ficou.textContent = "Aperte Ctrl+C para copiar:";
        }
      });
      const linha = criar("div", "fs-diagnostico");
      linha.append(botao, ficou);
      faixa.append(linha, previa);
      return faixa;
    }

    function falhou(erro, onde) {
      if (onde) etapa = onde;
      limparTela();
      desenharEntrada(false);
      resultado.replaceChildren(montarAviso(erro instanceof Falha ? erro.message : "Erro inesperado.", erro));
    }

    function desenharEntrada(pronto, dica) {
      entrada.classList.toggle("fs-compacta", pronto);
      const tem = (x) => itens.some((i) => i.tipo === x.tipo);
      chamada.textContent = pronto ? "Adicionar" : chamar(esperados.filter((x) => !tem(x)).map((x) => x.tipo));
      listaEsperados.hidden = pronto;
      listaEsperados.replaceChildren(...esperados.map((x) => {
        const linha = criar("li", tem(x) ? "fs-tem" : "");
        const marca = criar("i", "", tem(x) ? "✓" : "");
        marca.setAttribute("role", "img");
        marca.setAttribute("aria-label", tem(x) ? "Já escolhido" : "Falta");
        linha.append(marca, criar("strong", "", x.rotulo), criar("code", "", x.arquivo), criar("span", "", "Colunas: " + x.colunas.join(", ")));
        return linha;
      }));
      desenharIgnorados();
      escolhidos.replaceChildren(...itens.filter((i) => i.tipo).map((item) => {
        const ficha = criar("span", "fs-ficha");
        const tirar = criar("button", "", "×");
        tirar.type = "button";
        tirar.setAttribute("aria-label", "Remover " + item.arquivo.name);
        tirar.addEventListener("click", () => { itens = itens.filter((i) => i !== item); atualizar(); });
        ficha.append(criar("b", "", esperados.find((x) => x.tipo === item.tipo).rotulo), criar("span", "", item.arquivo.name), tirar);
        comDica(ficha, item.arquivo.name + (dica && dica[item.tipo] ? ". " + dica[item.tipo] : ""));
        return ficha;
      }));
    }

    // Com um resultado na tela, ele fica ofuscado e sem clique durante a carga
    function carregar(ligado) {
      carga.hidden = !ligado;
      area.setAttribute("aria-busy", ligado);
      resultado.inert = ligado;
      area.classList.toggle("fs-ofuscada", ligado && !!naTela);
    }
    function progresso(fracao, numero, total) {
      const valor = Math.min(99, Math.floor(fracao * 100)); // 100% só quando o resultado aparece
      feito = valor;
      trilho.firstElementChild.style.width = valor + "%";
      trilho.setAttribute("aria-valuenow", valor);
      painel.querySelector("#fs-porcento").textContent = valor + "%";
      painel.querySelector("#fs-qual").textContent = total > 1 ? `Arquivo ${numero} de ${total}` : "";
    }
    // Volta ao que estava na tela antes desta carga
    function cancelar() {
      vez++;
      itens = naTela ? naTela.itens : [];
      carregar(false);
      desenharEntrada(!!naTela, naTela && naTela.dica);
      campo.focus();
    }
    painel.querySelector("#fs-cancelar").addEventListener("click", cancelar);

    function limparTela() {
      naTela = null;
      resultado.replaceChildren(); // evita mostrar o resultado de outros arquivos
      carregar(false);
    }

    // Arquivo errado não trava: os certos seguem e ele aparece como ignorado
    function desenharIgnorados() {
      const recusados = itens.filter((i) => !i.tipo);
      ignorados.hidden = !recusados.length;
      ignorados.replaceChildren();
      if (!recusados.length) return;
      const [primeiro] = recusados;
      const faixa = montarAviso(plural(recusados.length, "arquivo ignorado", "arquivos ignorados"), new Falha(primeiro.motivo, primeiro.tecnico));
      faixa.setAttribute("role", "status");
      const lista = criar("ul");
      lista.append(...recusados.map((i) => criar("li", "", `${i.arquivo.name}: ${i.motivo}`)));
      faixa.querySelector("strong").after(lista);
      const tirar = criar("button", "fs-copiar", "Dispensar");
      tirar.type = "button";
      tirar.addEventListener("click", () => { itens = itens.filter((i) => i.tipo); atualizar(); });
      faixa.querySelector(".fs-copiar").after(tirar);
      ignorados.appendChild(faixa);
    }

    async function atualizar() {
      const minha = ++vez;
      const velha = () => minha !== vez || !fundo.isConnected;
      const certos = (lista) => lista.filter((i) => i.tipo);
      // Só mudaram os ignorados: o resultado da tela continua valendo
      if (naTela && certos(itens).length === certos(naTela.itens).length && certos(itens).every((i) => naTela.itens.includes(i))) {
        naTela.itens = itens;
        carregar(false);
        desenharEntrada(true, naTela.dica);
        return;
      }
      const porTipo = Object.fromEntries(esperados.map((x) => [x.tipo, itens.filter((i) => i.tipo === x.tipo).map((i) => i.arquivo)]));
      if (esperados.some((x) => !porTipo[x.tipo].length)) {
        limparTela();
        etapa = "escolha dos arquivos";
        desenharEntrada(false);
        return;
      }

      desenharEntrada(true);
      progresso(0, 1, 1);
      carregar(true);
      conteudo.scrollTop = 0;
      try {
        const { mostrar, dicas: dica } = await processar(porTipo, {
          etapa: (texto) => { etapa = texto; },
          progresso: (...p) => { if (!velha()) progresso(...p); },
          velha,
        });
        if (velha()) return;
        etapa = "montagem da tela";
        mostrar(resultado, falhou);
        naTela = { itens, dica };
        carregar(false);
        desenharEntrada(true, dica);
      } catch (erro) {
        if (!velha()) falhou(erro);
      }
    }

    // Tipos com "varios" se acumulam; nos outros, o novo substitui o anterior
    async function receber(arquivos) {
      for (const arquivo of arquivos) {
        const item = { arquivo, ...(await reconhecer(arquivo)) };
        const igual = (i) => i.arquivo.name === arquivo.name && i.arquivo.size === arquivo.size &&
          i.arquivo.lastModified === arquivo.lastModified;
        itens = [...itens.filter((i) => !igual(i) && !(item.tipo && i.tipo === item.tipo && !esperados.find((x) => x.tipo === item.tipo).varios)), item];
      }
      atualizar(); // sem esperar: soltar mais arquivos recomeça a carga
    }
    function adicionar(lista) {
      const arquivos = [...lista];
      if (arquivos.length) fila = fila.then(() => receber(arquivos));
    }

    campo.addEventListener("change", () => { adicionar(campo.files); campo.value = ""; });
    // Dá para soltar em qualquer lugar da janela enquanto o mini app está aberto
    fundo.addEventListener("dragover", () => entrada.classList.add("fs-sobre"));
    fundo.addEventListener("dragleave", (e) => { if (!fundo.contains(e.relatedTarget)) entrada.classList.remove("fs-sobre"); });
    fundo.addEventListener("drop", (e) => {
      entrada.classList.remove("fs-sobre");
      if (painel.offsetParent) adicionar(e.dataTransfer.files);
    });
    desenharEntrada(false);
  }

  Object.assign(window.FleetSystems, {
    lerArquivos, lerTitulos, areaDeArquivos,
    Falha, ehZip, decodificar, lerBytes, estragado, abrirZip, Cancelado,
    respirar, leitorCsv, informado, dataBr, paraData, paraDia, somarAoDia,
    diaDaSemana, MESES, SEMANA, grupoDoDia, n, pct, pct1,
    decimal, plural, criar, semAcento, tabela, mostrarDica, esconderDica,
    fimDoEixo, graficoColunas, graficoBarras, comDica, fazerSecoes, escolhaUnica,
  });
})();
