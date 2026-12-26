// Mini app Block Monitor: ofensores escalados e resultados da operação.
// Lê os arquivos (CSV ou ZIP) no próprio navegador. Nada é enviado nem guardado.
(function () {
  const FS = window.FleetSystems;
  const {
    Falha, ehZip, decodificar, lerBytes, estragado, abrirZip, Cancelado,
    respirar, leitorCsv, informado, dataBr, paraData, somarAoDia, diaDaSemana,
    MESES, SEMANA, grupoDoDia, n, pct, pct1, decimal,
    plural, criar, graficoBarras, comDica, escolhaUnica,
  } = FS;

  // ---------------------------------------------------------------- leitura

  async function lerTop10(arquivo) {
    try {
      const bytes = await lerBytes(arquivo);
      if (ehZip(bytes)) throw new Falha("é um arquivo do Excel ou ZIP. Use o formato CSV.");
      return lerTop(decodificar(bytes));
    } catch (e) {
      if (e instanceof Falha) e.message = "Arquivo de ofensores: " + e.message;
      throw e;
    }
  }

  // Lê um CSV do SPX aos poucos. Na memória ficam só as ATs, nunca o arquivo inteiro
  async function lerParte(parte, avancar, cancelado) {
    // Se não for UTF-8, começa de novo como windows-1252
    for (const codificacao of ["utf-8", "windows-1252"]) {
      const texto = new TextDecoder(codificacao, { fatal: codificacao === "utf-8" });
      const ats = new Map();
      const leitor = leitorDeAts(ats);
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
      return ats;
    }
  }

  // Junta as ATs de todos os arquivos do SPX. Lê do mais recente para o mais
  // antigo e fica com a primeira ocorrência, então vale o arquivo mais recente.
  // progresso(fração, número do arquivo, total de arquivos)
  async function lerSpx(arquivos, progresso, cancelado) {
    const ordem = [...arquivos].sort((a, b) => b.lastModified - a.lastModified);
    const total = ordem.reduce((soma, f) => soma + f.size, 0) || 1;
    const ats = new Map();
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
            lidas = await lerParte(parte, avancar, cancelado);
          } catch (e) {
            if (e instanceof Falha && parte.nome) e.message = `${parte.nome}: ${e.message}`;
            throw e;
          }
          feitos += parte.blob.size;
          csvs++;
          for (const [codigo, at] of lidas) {
            if (ats.has(codigo)) repetidas++;
            else ats.set(codigo, at);
          }
        }
      } catch (e) {
        if (e instanceof Falha) e.message = `Arquivo do SPX (${arquivo.name}): ${e.message}`;
        throw e;
      }
      anteriores += arquivo.size;
    }
    // O SPX pode mandar um CSV só com o cabeçalho junto com os outros
    if (!ats.size) throw new Falha("Arquivo do SPX: não há ATs nos arquivos escolhidos.");
    return { ats: [...ats.values()], csvs, repetidas, ordem };
  }

  // ---------------------------------------------------------------- regras

  // O SPX exporta alguns IDs como 3.65432E+06 e só corta os zeros do final.
  // Até 7 dígitos, completar com zeros devolve o ID exato (3654320). Acima
  // disso não há exemplo conferido, então o ID continua aproximado.
  // Devolve { id }, { aproximado, margem } ou { motivo } quando não dá para usar
  function lerDriver(valor) {
    if (/^[0-]*$/.test(valor)) return { motivo: "Sem Driver ID" }; // o SPX usa 0 quando não há motorista
    const partes = valor.match(/^(\d+)(?:[.,](\d+))?[eE]\+?(\d{1,2})$/);
    if (partes) {
      const decimais = partes[2] || "";
      const zeros = Number(partes[3]) - decimais.length;
      const digitos = BigInt(partes[1] + decimais);
      if (zeros > 0) {
        const margem = 10n ** BigInt(zeros);
        if (String(digitos * margem).length <= 7) return { id: String(digitos * margem) };
        return { aproximado: digitos * margem, margem };
      }
      const divisor = 10n ** BigInt(-zeros);
      if (digitos % divisor !== 0n) return { motivo: "Driver ID inválido" };
      return { id: String(digitos / divisor) };
    }
    const id = valor.replace(/[.,]/g, "");
    return /^\d+$/.test(id) ? { id } : { motivo: "Driver ID inválido" };
  }

  function lerQuantidade(valor) {
    if (/^\d+$/.test(valor)) return Number(valor);
    if (/^\d{1,3}([.,]\d{3})+$/.test(valor)) return Number(valor.replace(/[.,]/g, ""));
    if (/^\d+[.,]0+$/.test(valor)) return parseInt(valor, 10);
    return null;
  }

  function lerTop(texto) {
    const linhas = [];
    const leitor = leitorCsv({
      driver: ["driver id"],
      dias: ["dias trabalhados"],
      total: ["total ats"],
      abaixo: ["ats < 95% no d0", "ats ruins"],
    }, (linha) => linhas.push(linha));
    leitor.receber(texto);
    leitor.terminar();
    const top = new Map();
    for (const linha of linhas) {
      const { id } = lerDriver(linha.driver);
      if (!id) throw new Falha("há um Driver ID vazio, inválido ou abreviado. Baixe o CSV direto do Google Sheets.");
      const [dias, total, abaixo] = [linha.dias, linha.total, linha.abaixo].map(
        (v) => (/^\d+$/.test(v) ? Number(v) : NaN));
      if (!(dias > 0 && dias <= total && abaixo >= 0 && abaixo <= total)) {
        throw new Falha("há um histórico de motorista com números inválidos.");
      }
      const anterior = top.get(id);
      if (anterior && (anterior.dias !== dias || anterior.total !== total || anterior.abaixo !== abaixo)) {
        throw new Falha("o mesmo motorista aparece com históricos diferentes.");
      }
      top.set(id, { dias, total, abaixo });
    }
    if (!top.size) throw new Falha("não há motoristas na lista.");
    return top;
  }

  // O arquivo do SPX repete a AT em várias linhas; vale a primeira
  function leitorDeAts(ats) {
    return leitorCsv({
      at: ["task id"],
      hub: ["station name"],
      driver: ["driver id"],
      nome: ["driver name"],
      agency: ["agency"],
      status: ["status"],
      pedidos: ["number of order/to"],
      veiculo: ["planned vehicle type"],
      paradas: ["number of stops"],
      regiao: ["cluster"],
      tipo: ["vehicle type"],
    }, (linha) => {
      if (ats.has(linha.at)) return;
      if (!/^AT\d{8}[A-Za-z0-9]*$/.test(linha.at)) {
        throw new Falha("há um Task ID fora do formato esperado.");
      }
      // A cópia solta os textos do pedaço do arquivo, que assim sai da memória
      const at = structuredClone(linha);
      ats.set(at.at, at);
    }, ["regiao", "tipo"]);
  }

  const diaDaAt = (at) => at.at.slice(2, 10); // ATAAAAMMDD...

  // Soma os números das ATs por Agency, região etc. Usa as marcas postas por analisar()
  function contar(lista, campo) {
    const grupos = new Map();
    for (const at of lista) {
      const nome = informado(at[campo]);
      if (!grupos.has(nome)) {
        grupos.set(nome, { nome, ats: 0, pedidos: 0, comPedidos: 0, comparadas: 0, comOfensor: 0, abertas: 0, semMotorista: 0, reutilizacoes: 0, socorros: 0 });
      }
      const g = grupos.get(nome);
      g.ats++;
      g.pedidos += at.quantidade || 0;
      if (at.quantidade) g.comPedidos++;
      if (at.comparada) g.comparadas++;
      if (at.comOfensor) g.comOfensor++;
      if (at.aberta) g.abertas++;
      if (at.semMotorista) g.semMotorista++;
      if (at.reutilizacao) g.reutilizacoes++;
      if (at.socorro) g.socorros++;
    }
    return [...grupos.values()].sort((a, b) => b.ats - a.ats || a.nome.localeCompare(b.nome));
  }

  // Média sem as ATs vazias, que ainda não têm pedidos ou paradas
  function media(valores) {
    const cheios = valores.filter((v) => v > 0);
    return cheios.length ? cheios.reduce((a, b) => a + b, 0) / cheios.length : null;
  }

  // hub e agency vazios significam "todos"
  function filtrar(ats, { hub, agency }) {
    return ats.filter((a) => (!hub || informado(a.hub) === hub) && (!agency || informado(a.agency) === agency));
  }

  function analisar(ats, top) {
    const ofensores = [], naoConfirmadas = [], motoristas = new Map();
    let comparadas = 0;

    for (const at of ats) {
      at.quantidade = lerQuantidade(at.pedidos);
      at.socorro = ["", "-"].includes(at.veiculo) && ["", "-"].includes(at.paradas);
      const status = at.status.toLowerCase();
      const driver = lerDriver(at.driver);
      at.comparada = ["assigned", "complete"].includes(status);
      at.aberta = ["created", "assigned"].includes(status);
      at.semMotorista = at.aberta && driver.motivo === "Sem Driver ID";
      at.reutilizacao = false;
      at.comOfensor = at.comparada && !!driver.id && top.has(driver.id);
      if (driver.id) {
        const m = motoristas.get(driver.id) || { id: driver.id, nome: at.nome, agencies: new Set(), ats: 0, principal: at };
        m.ats++;
        m.agencies.add(at.agency || "-");
        // Reutilização: toda AT do motorista no dia além da principal, que é a
        // primeira que não for socorro
        if (m.ats > 1) {
          if (m.principal.socorro && !at.socorro) {
            m.principal.reutilizacao = true;
            m.principal = at;
          } else at.reutilizacao = true;
        }
        motoristas.set(driver.id, m);
      }
      if (!at.comparada) continue;
      comparadas++;
      if (driver.id) {
        if (at.comOfensor) ofensores.push({ ...at, id: driver.id, historico: top.get(driver.id) });
      } else if (driver.aproximado === undefined) {
        naoConfirmadas.push({ ...at, motivo: driver.motivo });
      } else {
        // O intervalo só serve para descartar, nunca para confirmar um motorista
        const perto = [...top.keys()].some((id) => {
          const distancia = BigInt(id) - driver.aproximado;
          return (distancia < 0n ? -distancia : distancia) <= driver.margem;
        });
        if (perto) naoConfirmadas.push({ ...at, motivo: "Driver ID abreviado, parecido com um da lista" });
      }
    }
    return {
      ats, comparadas, ofensores, naoConfirmadas,
      motoristas: motoristas.size,
      idsMotoristas: [...motoristas.keys()],
      abertas: ats.filter((a) => a.aberta).length,
      semMotorista: ats.filter((a) => a.semMotorista).length,
      mediaPedidos: media(ats.map((a) => a.quantidade)),
      mediaParadas: media(ats.map((a) => lerQuantidade(a.paradas))),
      semIdExato: ats.filter((a) => !lerDriver(a.driver).id).length,
      pedidos: ats.reduce((soma, a) => soma + (a.quantidade || 0), 0),
      semPedidos: ats.filter((a) => a.quantidade === null).length,
      socorros: ats.filter((a) => a.socorro).length,
      reutilizacoes: ats.filter((a) => a.reutilizacao).length,
      status: contar(ats, "status"),
      agencies: contar(ats, "agency"),
      regioes: contar(ats, "regiao"),
      veiculos: contar(ats, "tipo"),
      repetidos: [...motoristas.values()].filter((m) => m.ats > 1).sort((a, b) => b.ats - a.ats),
    };
  }

  // Junta as análises de vários dias em um só resultado
  function somarDias(analises) {
    const soma = { dias: analises.length, ats: [], comparadas: 0, comOfensor: 0, pedidos: 0, socorros: 0, reutilizacoes: 0, abertas: 0, semMotorista: 0, duvidas: 0 };
    const motoristas = new Set(), ofensores = new Map();
    for (const { dia, r } of analises) {
      for (const at of r.ats) soma.ats.push(at);
      soma.comparadas += r.comparadas;
      soma.comOfensor += r.ofensores.length;
      soma.duvidas += r.naoConfirmadas.length;
      for (const campo of ["pedidos", "socorros", "reutilizacoes", "abertas", "semMotorista"]) soma[campo] += r[campo];
      r.idsMotoristas.forEach((id) => motoristas.add(id));
      for (const o of r.ofensores) {
        const p = ofensores.get(o.id) || { id: o.id, nome: o.nome, agencies: new Set(), dias: new Set(), ats: 0, historico: o.historico };
        p.ats++;
        p.dias.add(dia);
        p.agencies.add(informado(o.agency));
        ofensores.set(o.id, p);
      }
    }
    soma.quantasAts = soma.ats.length;
    soma.motoristas = motoristas.size;
    soma.ofensores = [...ofensores.values()].sort((a, b) => b.ats - a.ats || b.dias.size - a.dias.size);
    return soma;
  }

  // ---------------------------------------------------------------- tela

  // O que cada número significa. Usado nas dicas e na ajuda
  const SIGNIFICADOS = {
    "ATs": "Atribuições do dia ou do período. A data é a do código da AT.",
    "Ofensores": "Motoristas da lista de ofensores que estão escalados.",
    "ATs com ofensor": "Parte das ATs verificadas que está com um ofensor. Usa a lista atual em todo o período.",
    "ATs ruins": "ATs do histórico do ofensor com menos de 95% no D0.",
    "Verificadas": "ATs em Assigned ou Complete, as únicas conferidas com a lista de ofensores.",
    "Não confirmadas": "ATs sem Driver ID, ou com ID incompleto, que não dá para comparar com a lista.",
    "Reutilização": "ATs além da primeira do mesmo motorista no dia. Inclui socorros.",
    "Socorros": "ATs sem veículo planejado e sem número de paradas.",
    "Sem motorista": "ATs em aberto que ainda não têm motorista.",
    "Em aberto": "ATs em Created ou Assigned.",
    "Motoristas": "Motoristas diferentes, cada um contado uma vez.",
    "Pedidos por AT": "Média sem as ATs que ainda não têm pedidos.",
    "Paradas por AT": "Média sem as ATs que ainda não têm paradas.",
  };
  const significado = (nome) => SIGNIFICADOS[{
    "Com ofensor": "ATs com ofensor", "% com ofensor": "ATs com ofensor", "% de ATs com ofensor": "ATs com ofensor",
    "Motoristas ativos": "Motoristas",
  }[nome] || nome];

  // As peças comuns recebem daqui a explicação de cada número
  const tabela = (titulos, linhas) => FS.tabela(titulos, linhas, significado);
  const fazerSecoes = (area, abertas) => FS.fazerSecoes(area, abertas, significado);
  const graficoColunas = (titulo, dados, opcoes) => FS.graficoColunas(titulo, dados, { ...opcoes, significado });
  const contarPessoas = (r) => new Set(r.ofensores.map((o) => o.id)).size;

  function cartaoOfensor(o, comHub) {
    const h = o.historico;
    const cartao = criar("div", "fs-cartao");
    const topo = criar("div", "fs-cartao-topo");
    topo.appendChild(criar("strong", "", o.nome || "Nome não informado"));
    if (o.socorro) topo.appendChild(criar("span", "fs-selo", "SOCORRO"));
    const taxa = criar("div", "fs-taxa");
    taxa.append(criar("strong", "", pct(h.abaixo, h.total)), criar("span", "", "ATs ruins"));
    comDica(taxa, SIGNIFICADOS["ATs ruins"]);
    const barra = criar("div", "fs-barra");
    const cheia = criar("div");
    cheia.style.width = (h.abaixo / h.total) * 100 + "%";
    barra.appendChild(cheia);
    const historico = criar("div", "fs-discreto",
      `${n(h.abaixo)} de ${plural(h.total, "AT", "ATs")} · ${plural(h.dias, "dia trabalhado", "dias trabalhados")}`);
    comDica(historico, `Reutilizações no histórico: ${n(h.total - h.dias)} (${pct(h.total - h.dias, h.total)}).`);
    const rodape = criar("div", "fs-cartao-rodape");
    rodape.append(criar("span", "", o.at), criar("span", "", "ID " + o.id));
    cartao.append(topo,
      criar("div", "fs-discreto", [informado(o.agency), o.status, ...(comHub ? [informado(o.hub)] : [])].join(" · ")),
      taxa, barra, historico, rodape);
    return cartao;
  }

  function numero(nome, valor, dica, variacao) {
    const item = criar("div", "fs-numero");
    item.append(criar("strong", "", valor), criar("span", "", nome));
    if (variacao) item.appendChild(variacao);
    comDica(item, [significado(nome), dica].filter(Boolean).join(" "));
    return item;
  }

  function mostrarOperacao(area, r, { recorte, comHub, abertas }) {
    const secao = fazerSecoes(area, abertas);

    const pessoas = contarPessoas(r), duvidas = r.naoConfirmadas.length;
    let classe = "fs-ok", aviso = "Nenhum ofensor";
    const detalhes = [...recorte];
    if (!r.ats.length) {
      classe = "fs-atencao"; aviso = "Nenhuma AT com esses filtros";
    } else if (pessoas) {
      classe = "fs-perigo"; aviso = plural(pessoas, "ofensor", "ofensores");
      if (r.ofensores.length !== pessoas) detalhes.push(`em ${r.ofensores.length} ATs`);
    } else if (!r.comparadas) {
      classe = "fs-atencao"; aviso = "Nenhuma AT em Assigned ou Complete";
    } else if (duvidas) {
      classe = "fs-atencao"; aviso = "Nenhum ofensor confirmado";
    }
    if (duvidas) detalhes.push(plural(duvidas, "AT não confirmada", "ATs não confirmadas"));
    const faixa = criar("div", "fs-faixa " + classe);
    faixa.setAttribute("role", "status");
    faixa.append(criar("strong", "", aviso), criar("span", "", detalhes.join(" · ")));
    area.appendChild(faixa);
    if (!r.ats.length) return;

    if (r.ofensores.length) {
      const cartoes = criar("div", "fs-ofensores");
      cartoes.append(...r.ofensores.map((o) => cartaoOfensor(o, comHub)));
      area.appendChild(cartoes);
    }

    const resumo = criar("div", "fs-resumo");
    const fora = (q, porque) => (q ? `${plural(q, "AT", "ATs")} ${porque}` : "");
    resumo.append(
      numero("ATs", n(r.ats.length), `${n(r.comparadas)} verificadas (Assigned e Complete).`),
      numero("Sem motorista", n(r.semMotorista)),
      numero("Em aberto", n(r.abertas)),
      numero("Socorros", n(r.socorros)),
      numero("Reutilização", n(r.reutilizacoes)),
      numero("Motoristas", n(r.motoristas), fora(r.semIdExato, "sem Driver ID exato fora desta conta.")),
      numero("Pedidos/TOs", n(r.pedidos), fora(r.semPedidos, "sem quantidade legível fora desta soma.")),
      numero("Pedidos por AT", decimal(r.mediaPedidos)),
      numero("Paradas por AT", decimal(r.mediaParadas)));
    area.appendChild(resumo);

    if (duvidas) {
      secao("Não confirmadas", duvidas, tabela(["AT", "Motorista", "Agency", "Status", "Motivo"],
        r.naoConfirmadas.map((a) => [a.at, a.nome || "-", a.agency || "-", a.status, a.motivo])), true);
    }
    secao("Agencies", r.agencies.length, tabela(["Agency", "ATs", "Ofensores", "Reutilização", "Socorros", "Sem motorista", "Em aberto", "Pedidos/TOs", "Pedidos por AT"],
      r.agencies.map((a) => [a.nome, n(a.ats), n(a.comOfensor), n(a.reutilizacoes), n(a.socorros), n(a.semMotorista), n(a.abertas), n(a.pedidos),
        decimal(a.comPedidos ? a.pedidos / a.comPedidos : null)])));
    for (const [titulo, grupos] of [["Regiões", r.regioes], ["Veículos", r.veiculos], ["Status", r.status]]) {
      if (grupos.length === 1 && grupos[0].nome === "Não informado") continue; // coluna ausente ou vazia
      secao(titulo, grupos.length, tabela([titulo === "Status" ? "Status" : titulo === "Regiões" ? "Região" : "Veículo", "ATs", "% das ATs", "Ofensores", "Reutilização", "Socorros", "Pedidos/TOs"],
        grupos.map((g) => [g.nome, n(g.ats), pct1(g.ats, r.ats.length), n(g.comOfensor), n(g.reutilizacoes), n(g.socorros), n(g.pedidos)])));
    }
    if (r.repetidos.length) {
      secao("Motoristas com mais de uma AT", r.repetidos.length, tabela(["Driver ID", "Motorista", "Agency", "ATs"],
        r.repetidos.map((m) => [m.id, m.nome || "-", [...m.agencies].join(", "), n(m.ats)])));
    }
  }

  // "atual" e "anterior" são períodos do mesmo tamanho; anterior é null quando
  // os arquivos não cobrem o período de antes
  function mostrarResultados(area, analises, anterior, { de, ate, tipo, abertas }) {
    const secao = fazerSecoes(area, abertas);
    const total = somarDias(analises);
    if (!total.ats.length) {
      const faixa = criar("div", "fs-faixa fs-atencao");
      faixa.appendChild(criar("strong", "", "Nenhuma AT nesse período"));
      area.appendChild(faixa);
      return;
    }

    // Variação contra o período anterior. Só o ofensor tem lado bom e ruim
    function variacao(campo) {
      if (!anterior || !anterior[campo]) return null;
      const v = total[campo] / anterior[campo] - 1;
      return criar("em", "", `${v > 0 ? "▲" : v < 0 ? "▼" : "="} ${Math.abs(v).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 })}`);
    }
    function variacaoOfensor() {
      if (!anterior || !anterior.comparadas || !total.comparadas) return null;
      const v = (total.comOfensor / total.comparadas - anterior.comOfensor / anterior.comparadas) * 100;
      const texto = Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
      const igual = texto === "0";
      return criar("em", igual ? "" : v > 0 ? "fs-pior" : "fs-melhor", `${igual ? "=" : v > 0 ? "▲" : "▼"} ${texto} p.p.`);
    }
    const resumo = criar("div", "fs-resumo");
    resumo.append(
      numero("ATs com ofensor", pct1(total.comOfensor, total.comparadas),
        `${n(total.comOfensor)} de ${n(total.comparadas)} ATs verificadas.`, variacaoOfensor()),
      numero("ATs", n(total.ats.length), "", variacao("quantasAts")),
      numero("Pedidos/TOs", n(total.pedidos), "", variacao("pedidos")),
      numero("Motoristas", n(total.motoristas), "", variacao("motoristas")),
      numero("Reutilização", n(total.reutilizacoes), "", variacao("reutilizacoes")),
      numero("Socorros", n(total.socorros), "", variacao("socorros")));
    area.appendChild(resumo);
    const nota = [];
    if (anterior) nota.push(`Comparado com ${dataBr(anterior.de)} a ${dataBr(anterior.ate)}`);
    if (total.duvidas) nota.push(`${plural(total.duvidas, "AT não confirmada", "ATs não confirmadas")} fora dos ofensores`);
    if (nota.length) area.appendChild(criar("p", "fs-discreto fs-nota", nota.join(" · ")));

    // Agrupa os dias em dia, semana ou mês. Grupo cortado pela borda do período é parcial
    const grupos = new Map();
    for (const a of analises) {
      const g = grupoDoDia(a.dia, tipo);
      if (!grupos.has(g.inicio)) grupos.set(g.inicio, { ...g, analises: [], parcial: g.inicio < de || g.fim > ate });
      grupos.get(g.inicio).analises.push(a);
    }
    const lista = [...grupos.values()].map((g) => ({ ...g, soma: somarDias(g.analises) }));
    const inteiro = (v) => (Number.isInteger(v) ? n(v) : "");
    const compacto = (v) => (v >= 10000 ? (v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mil" : inteiro(v));
    const porcento = (v) => v.toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 });
    const serie = (valor, texto) => lista.map((g) => ({
      rotulo: g.rotulo, valor: valor(g.soma), parcial: g.parcial,
      dica: [g.nome, texto(g.soma), ...(g.parcial ? ["Período incompleto"] : [])],
    }));
    const graficos = criar("div", "fs-graficos");
    graficos.append(
      graficoColunas("% de ATs com ofensor", serie((s) => (s.comparadas ? s.comOfensor / s.comparadas : null),
        (s) => `${pct1(s.comOfensor, s.comparadas)} (${n(s.comOfensor)} de ${n(s.comparadas)})`), { formato: porcento, classe: "fs-vermelho" }),
      graficoColunas("ATs", serie((s) => s.ats.length, (s) => plural(s.ats.length, "AT", "ATs")), { formato: compacto }),
      graficoColunas("Pedidos/TOs", serie((s) => s.pedidos, (s) => plural(s.pedidos, "pedido", "pedidos")), { formato: compacto }),
      graficoColunas("Motoristas ativos", serie((s) => s.motoristas, (s) => plural(s.motoristas, "motorista", "motoristas")), { formato: compacto }),
      graficoColunas("Reutilização", serie((s) => s.reutilizacoes, (s) => plural(s.reutilizacoes, "reutilização", "reutilizações")), { formato: compacto }),
      graficoColunas("Socorros", serie((s) => s.socorros, (s) => plural(s.socorros, "socorro", "socorros")), { formato: compacto }));

    const porSemana = SEMANA.map((rotulo, i) => {
      const dias = analises.filter((a) => diaDaSemana(a.dia) === i);
      const soma = dias.reduce((s, a) => s + a.r.ats.length, 0);
      return { rotulo, valor: dias.length ? soma / dias.length : null,
        dica: [rotulo, dias.length ? `${decimal(soma / dias.length)} ATs por dia` : "Sem dados", `Média de ${plural(dias.length, "dia", "dias")}`] };
    });
    graficos.appendChild(graficoColunas("Média de ATs por dia da semana", porSemana, { formato: (v) => compacto(Math.round(v)) }));
    const agencies = contar(total.ats, "agency");
    graficos.appendChild(graficoBarras("Participação por Agency", agencies.map((a) => ({
      nome: a.nome, valor: a.ats, texto: pct1(a.ats, total.ats.length),
      dica: [a.nome, plural(a.ats, "AT", "ATs"), `${pct1(a.comOfensor, a.comparadas)} com ofensor`],
    }))));
    area.appendChild(graficos);

    if (total.ofensores.length) {
      secao("Ofensores no período", total.ofensores.length, tabela(["Motorista", "Driver ID", "Agency", "ATs", "Dias", "ATs ruins"],
        total.ofensores.map((o) => [o.nome || "-", o.id, [...o.agencies].join(", "), n(o.ats), n(o.dias.size),
          pct(o.historico.abaixo, o.historico.total)])), true);
    }
    secao("Agencies", agencies.length, tabela(["Agency", "ATs", "% das ATs", "Pedidos/TOs", "Com ofensor", "% com ofensor", "Reutilização", "Socorros", "Sem motorista", "Em aberto"],
      agencies.map((a) => [a.nome, n(a.ats), pct1(a.ats, total.ats.length), n(a.pedidos), n(a.comOfensor), pct1(a.comOfensor, a.comparadas),
        n(a.reutilizacoes), n(a.socorros), n(a.semMotorista), n(a.abertas)])));
    secao({ dia: "Por dia", semana: "Por semana", mes: "Por mês" }[tipo], lista.length,
      tabela(["Período", "ATs", "Pedidos/TOs", "Motoristas", "Reutilização", "Socorros", "Com ofensor", "% com ofensor"],
        lista.map(({ nome, parcial, soma: s }) => [nome + (parcial ? " (incompleto)" : ""), n(s.ats.length), n(s.pedidos), n(s.motoristas),
          n(s.reutilizacoes), n(s.socorros), n(s.comOfensor), pct1(s.comOfensor, s.comparadas)])));
  }

  // Monta abas e filtros com o que existe nos arquivos e refaz a análise a cada troca
  function mostrarComFiltros(area, ats, top, aoFalhar) {
    const porDia = new Map();
    for (const at of ats) {
      const d = diaDaAt(at);
      if (!porDia.has(d)) porDia.set(d, []);
      porDia.get(d).push(at);
    }
    const diasDoArquivo = [...porDia.keys()].sort();
    const primeiro = diasDoArquivo[0], ultimo = diasDoArquivo[diasDoArquivo.length - 1];
    const variosAnos = primeiro.slice(0, 4) !== ultimo.slice(0, 4);
    let analises = new Map(); // dia -> análise, com os filtros de Hub e Agency

    // ---- filtros que valem para as duas abas
    const barra = criar("div", "fs-barra-topo");
    const filtros = criar("div", "fs-filtros");
    function filtro(nome, id, todos, campo) {
      const valores = [...new Set(ats.map((a) => informado(a[campo])))].sort((a, b) => a.localeCompare(b));
      const rotulo = comDica(criar("label", "", nome), `Mostra só os números de ${nome === "Hub" ? "um Hub" : "uma Agency"}, nas duas abas.`);
      const lista = criar("select");
      lista.id = id;
      for (const [valor, texto] of [["", todos], ...valores.map((v) => [v, v])]) {
        const opcao = criar("option", "", texto);
        opcao.value = valor;
        lista.appendChild(opcao);
      }
      lista.addEventListener("change", analisarTudo);
      rotulo.appendChild(lista);
      filtros.appendChild(rotulo);
      return lista;
    }
    const hub = filtro("Hub", "fs-filtro-hub", "Todos", "hub");
    const agency = filtro("Agency", "fs-filtro-agency", "Todas", "agency");

    // ---- aba Operação: um dia
    const operacao = criar("div");
    operacao.id = "fs-aba-operacao";
    const dias = criar("div", "fs-dias");
    dias.setAttribute("role", "group");
    dias.setAttribute("aria-label", "Data");
    const painelDia = criar("div");
    const abertasDia = new Map();
    let dia = ultimo; // começa no mais recente
    // Com muitos dias, mostra um mês por vez
    const meses = [...new Set(diasDoArquivo.map((d) => d.slice(0, 6)))];
    let mes = null;
    if (diasDoArquivo.length > 14 && meses.length > 1) {
      mes = criar("select");
      mes.id = "fs-mes";
      mes.setAttribute("aria-label", "Mês");
      comDica(mes, "Escolha o mês para ver os dias dele.");
      for (const m of meses) {
        const opcao = criar("option");
        opcao.value = m;
        mes.appendChild(opcao);
      }
      mes.value = ultimo.slice(0, 6);
      mes.addEventListener("change", () => {
        dia = diasDoArquivo.filter((d) => d.startsWith(mes.value)).pop();
        redesenhar();
      });
    }
    operacao.append(dias, painelDia);

    function desenharDias() {
      if (mes) {
        for (const opcao of mes.options) {
          const pessoas = new Set();
          for (const [d, r] of analises) if (d.startsWith(opcao.value)) r.ofensores.forEach((o) => pessoas.add(o.id));
          opcao.textContent = `${MESES[+opcao.value.slice(4) - 1]}/${opcao.value.slice(0, 4)}` +
            (pessoas.size ? ` · ${plural(pessoas.size, "ofensor", "ofensores")}` : "");
        }
      }
      const visiveis = mes ? diasDoArquivo.filter((d) => d.startsWith(mes.value)) : diasDoArquivo;
      dias.replaceChildren(...(mes ? [mes] : []), ...visiveis.map((d) => {
        const r = analises.get(d);
        const pessoas = contarPessoas(r), duvidas = r.naoConfirmadas.length;
        const botao = criar("button", "fs-dia" + (d === dia ? " fs-ativo" : ""),
          mes ? d.slice(6) : variosAnos ? dataBr(d) : dataBr(d).slice(0, 5));
        botao.type = "button";
        botao.dataset.dia = d;
        if (pessoas) botao.appendChild(criar("span", "fs-marca", n(pessoas)));
        else if (duvidas) botao.appendChild(criar("span", "fs-marca fs-duvida", "?"));
        botao.setAttribute("aria-pressed", d === dia);
        botao.dataset.dica = `${plural(r.ats.length, "AT", "ATs")}, ${plural(pessoas, "ofensor", "ofensores")}` +
          (duvidas ? `, ${plural(duvidas, "não confirmada", "não confirmadas")}` : "");
        botao.setAttribute("aria-label", `${dataBr(d)}: ${botao.dataset.dica}`);
        botao.addEventListener("click", () => {
          dia = d;
          redesenhar();
          dias.querySelector(".fs-ativo").focus();
        });
        return botao;
      }));
    }
    function desenharDia() {
      desenharDias();
      mostrarOperacao(painelDia, analises.get(dia), {
        recorte: [dataBr(dia), hub.value, agency.value].filter(Boolean),
        comHub: !hub.value && hub.options.length > 2,
        abertas: abertasDia,
      });
    }

    // ---- aba Resultados: um período
    const resultados = criar("div");
    resultados.id = "fs-aba-resultados";
    const controles = criar("div", "fs-controles");
    const painelPeriodo = criar("div");
    const abertasPeriodo = new Map();
    const duracao = (a, b) => Math.round((paraData(b) - paraData(a)) / 86400000) + 1;
    const comTraco = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
    let de = primeiro, ate = ultimo;
    let tipo = duracao(de, ate) <= 31 ? "dia" : duracao(de, ate) <= 180 ? "semana" : "mes";
    const inicioDoAtalho = { tudo: primeiro, 7: somarAoDia(ultimo, -6), 30: somarAoDia(ultimo, -29) };
    const atalhos = escolhaUnica("Período", [["tudo", "Tudo"], ["7", "7 dias"], ["30", "30 dias"]].filter(
      ([v]) => v === "tudo" || inicioDoAtalho[v] > primeiro), (v) => {
      de = inicioDoAtalho[v]; ate = ultimo;
      redesenhar();
    }, { tudo: "Todos os dias dos arquivos.", 7: "Os 7 últimos dias dos arquivos.", 30: "Os 30 últimos dias dos arquivos." });
    const tipos = escolhaUnica("Agrupar por", [["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"]], (v) => { tipo = v; redesenhar(); },
      { dia: "Uma coluna por dia nos gráficos.", semana: "Uma coluna por semana, de segunda a domingo.", mes: "Uma coluna por mês." });
    const intervalo = criar("div", "fs-intervalo");
    const [campoDe, campoAte] = ["De", "Até"].map((nome) => {
      const rotulo = comDica(criar("label", "", nome), "Compara com o período anterior de mesmo tamanho, se ele estiver nos arquivos.");
      const campo = criar("input");
      campo.type = "date";
      campo.min = comTraco(primeiro);
      campo.max = comTraco(ultimo);
      campo.addEventListener("change", () => {
        const valor = campo.value.replace(/-/g, "");
        if (valor && valor >= primeiro && valor <= ultimo) { // fora disso, volta ao que era
          if (nome === "De") { de = valor; if (ate < de) ate = de; } else { ate = valor; if (de > ate) de = ate; }
        }
        redesenhar();
      });
      rotulo.appendChild(campo);
      intervalo.appendChild(rotulo);
      return campo;
    });
    campoDe.id = "fs-de";
    campoAte.id = "fs-ate";
    controles.append(atalhos.grupo, intervalo, tipos.grupo);
    resultados.append(controles, painelPeriodo);

    function desenharPeriodo() {
      campoDe.value = comTraco(de);
      campoAte.value = comTraco(ate);
      const atalho = ["tudo", "7", "30"].find((v) => inicioDoAtalho[v] === de && ate === ultimo);
      atalhos.marcar(atalho);
      tipos.marcar(tipo);
      const recorte = (a, b) => diasDoArquivo.filter((d) => d >= a && d <= b).map((d) => ({ dia: d, r: analises.get(d) }));
      const antesAte = somarAoDia(de, -1), antesDe = somarAoDia(de, -duracao(de, ate));
      let anterior = null;
      if (antesDe >= primeiro) anterior = { ...somarDias(recorte(antesDe, antesAte)), de: antesDe, ate: antesAte };
      mostrarResultados(painelPeriodo, recorte(de, ate), anterior, { de, ate, tipo, abertas: abertasPeriodo });
    }

    // ---- troca de aba
    const desenhar = { operacao: desenharDia, resultados: desenharPeriodo };
    function redesenhar() {
      try {
        desenhar[aba]();
      } catch (erro) {
        aoFalhar(erro, "aba " + aba);
      }
    }
    let aba = "operacao";
    const abas = escolhaUnica("Visão", [["operacao", "Operação"], ["resultados", "Resultados"]], abrirAba,
      { operacao: "Um dia por vez: quem está escalado e o que falta resolver.", resultados: "A evolução no período, para reuniões." });
    abas.grupo.id = "fs-abas";
    function abrirAba(nova) {
      aba = nova;
      abas.marcar(aba);
      operacao.hidden = aba !== "operacao";
      resultados.hidden = aba !== "resultados";
      redesenhar();
    }
    function analisarTudo() {
      const escolha = { hub: hub.value, agency: agency.value };
      analises = new Map(diasDoArquivo.map((d) => [d, analisar(filtrar(porDia.get(d), escolha), top)]));
      redesenhar();
    }
    barra.append(abas.grupo, filtros);
    area.replaceChildren(barra, operacao, resultados);
    analises = new Map(diasDoArquivo.map((d) => [d, analisar(porDia.get(d), top)]));
    abas.marcar(aba);
    resultados.hidden = true;
    desenharDia(); // um erro aqui é tratado por quem está carregando
  }

  // ---------------------------------------------------------------- Block Monitor

  // Descobre pelo cabeçalho se o arquivo é do SPX ou a top_10
  async function reconhecer(arquivo) {
    if (/\.xlsx?$/i.test(arquivo.name)) return { motivo: "é do Excel. Use CSV." };
    try {
      const inicio = new Uint8Array(await arquivo.slice(0, 4096).arrayBuffer());
      if (ehZip(inicio)) return { tipo: "spx" };
      const titulos = decodificar(inicio).split(/\r?\n/, 1)[0].toLowerCase();
      if (titulos.includes("task id")) return { tipo: "spx" };
      if (titulos.includes("driver id") && titulos.includes("dias trabalhados")) return { tipo: "top" };
      return { motivo: "não é a exportação do SPX nem a lista de ofensores." };
    } catch (erro) {
      return { motivo: "não foi possível ler." };
    }
  }

  function abrirBlockMonitor(painel, { fundo, conteudo }) {
    painel.innerHTML = `
      <div id="fs-entrada">
        <label id="fs-soltar" data-dica="Solte ou clique para escolher. SPX em CSV ou ZIP, um ou mais; ofensores em CSV. Tudo é lido só neste navegador.">
          <input id="fs-arquivos" type="file" accept=".csv,.zip" multiple>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4"/></svg>
          <strong id="fs-chamada"></strong>
        </label>
        <div id="fs-escolhidos"></div>
      </div>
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
        `FleetSystems ${FS.versao} · Block Monitor · ${navegador}`,
        `Arquivos: ${itens.length} (SPX ${contar((i) => i.tipo === "spx")}, ofensores ${contar((i) => i.tipo === "top")}, recusados ${contar((i) => !i.tipo)}; ` +
          `ZIP ${contar((i) => /\.zip$/i.test(i.arquivo.name))}) · ${decimal(mega)} MB`,
        `Etapa: ${etapa}${etapa === "leitura do SPX" ? `, ${feito}%` : ""}`,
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

    function avisar(texto, erro) {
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
      resultado.replaceChildren(faixa);
    }

    function falhou(erro, onde) {
      if (onde) etapa = onde;
      limparTela();
      desenharEntrada(false);
      avisar(erro instanceof Falha ? erro.message : "Erro inesperado.", erro);
    }

    function desenharEntrada(pronto, dica) {
      entrada.classList.toggle("fs-compacta", pronto);
      const temSpx = itens.some((i) => i.tipo === "spx"), temTop = itens.some((i) => i.tipo === "top");
      chamada.textContent = pronto ? "Adicionar"
        : temSpx && !temTop ? "Agora, os ofensores"
        : temTop && !temSpx ? "Agora, o arquivo do SPX"
        : "Solte aqui o SPX e os ofensores";
      escolhidos.replaceChildren(...itens.map((item) => {
        const ficha = criar("span", "fs-ficha" + (item.tipo ? "" : " fs-recusada"));
        const tirar = criar("button", "", "×");
        tirar.type = "button";
        tirar.setAttribute("aria-label", "Remover " + item.arquivo.name);
        tirar.addEventListener("click", () => { itens = itens.filter((i) => i !== item); atualizar(); });
        ficha.append(criar("b", "", { spx: "SPX", top: "Ofensores" }[item.tipo] || "?"), criar("span", "", item.arquivo.name), tirar);
        comDica(ficha, item.arquivo.name + (item.tipo === "spx" && dica ? ". " + dica : ""));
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

    async function atualizar() {
      const minha = ++vez;
      const velha = () => minha !== vez || !fundo.isConnected;
      const recusado = itens.find((i) => !i.tipo);
      const spx = itens.filter((i) => i.tipo === "spx").map((i) => i.arquivo);
      const top10 = itens.find((i) => i.tipo === "top");
      if (recusado || !spx.length || !top10) {
        limparTela();
        desenharEntrada(false);
        etapa = "escolha dos arquivos";
        if (recusado) avisar(`${recusado.arquivo.name}: ${recusado.motivo}`, new Falha(recusado.motivo));
        return;
      }

      desenharEntrada(true);
      progresso(0, 1, spx.length);
      carregar(true);
      conteudo.scrollTop = 0;
      try {
        etapa = "lista de ofensores";
        const top = await lerTop10(top10.arquivo);
        if (velha()) return;
        etapa = "leitura do SPX";
        const lido = await lerSpx(spx, (...p) => { if (!velha()) progresso(...p); }, velha);
        if (velha()) return;
        const quando = (f) => new Date(f.lastModified).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
        const dica = lido.csvs > 1
          ? `${lido.repetidas} AT(s) repetida(s) entre os arquivos: vale a do mais recente. Ordem: ${lido.ordem.map((f) => `${f.name} (${quando(f)})`).join(", ")}.`
          : "";
        etapa = "montagem da tela";
        mostrarComFiltros(resultado, lido.ats, top, falhou);
        naTela = { itens, dica };
        carregar(false);
        desenharEntrada(true, dica);
      } catch (erro) {
        if (!velha()) falhou(erro);
      }
    }

    // Os do SPX se acumulam; uma top_10 nova substitui a anterior
    async function receber(arquivos) {
      for (const arquivo of arquivos) {
        const item = { arquivo, ...(await reconhecer(arquivo)) };
        const igual = (i) => i.arquivo.name === arquivo.name && i.arquivo.size === arquivo.size &&
          i.arquivo.lastModified === arquivo.lastModified;
        itens = [...itens.filter((i) => !igual(i) && !(item.tipo === "top" && i.tipo === "top")), item];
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

  // Códigos do modo códigos: [código, seletor, títulos aceitos]. São fixos: elemento
  // novo ganha o próximo número, no fim da lista, e número antigo não é reaproveitado
  const CODIGOS = [
    ["bm-01", "#fs-soltar"],
    ["bm-02", ".fs-ficha"],
    ["bm-03", "#fs-carga"],
    ["bm-04", "#fs-cancelar"],
    ["bm-05", "#fs-abas button[data-valor='operacao']"],
    ["bm-06", "#fs-abas button[data-valor='resultados']"],
    ["bm-07", "label:has(#fs-filtro-hub)"],
    ["bm-08", "label:has(#fs-filtro-agency)"],
    ["bm-09", "#fs-mes"],
    ["bm-10", ".fs-dia"],
    ["bm-11", "#fs-aba-operacao .fs-faixa"],
    ["bm-12", ".fs-cartao"],
    ["bm-13", "#fs-aba-operacao .fs-numero", "ATs"],
    ["bm-14", "#fs-aba-operacao .fs-numero", "Sem motorista"],
    ["bm-15", "#fs-aba-operacao .fs-numero", "Em aberto"],
    ["bm-16", "#fs-aba-operacao .fs-numero", "Socorros"],
    ["bm-17", "#fs-aba-operacao .fs-numero", "Reutilização"],
    ["bm-18", "#fs-aba-operacao .fs-numero", "Motoristas"],
    ["bm-19", "#fs-aba-operacao .fs-numero", "Pedidos/TOs"],
    ["bm-20", "#fs-aba-operacao .fs-numero", "Pedidos por AT"],
    ["bm-21", "#fs-aba-operacao .fs-numero", "Paradas por AT"],
    ["bm-22", "#fs-aba-operacao .fs-secao", "Não confirmadas"],
    ["bm-23", "#fs-aba-operacao .fs-secao", "Agencies"],
    ["bm-24", "#fs-aba-operacao .fs-secao", "Regiões"],
    ["bm-25", "#fs-aba-operacao .fs-secao", "Veículos"],
    ["bm-26", "#fs-aba-operacao .fs-secao", "Status"],
    ["bm-27", "#fs-aba-operacao .fs-secao", "Motoristas com mais de uma AT"],
    ["bm-28", ".fs-escolha[aria-label='Período']"],
    ["bm-29", "label:has(#fs-de)"],
    ["bm-30", "label:has(#fs-ate)"],
    ["bm-31", ".fs-escolha[aria-label='Agrupar por']"],
    ["bm-32", "#fs-aba-resultados .fs-numero", "ATs com ofensor"],
    ["bm-33", "#fs-aba-resultados .fs-numero", "ATs"],
    ["bm-34", "#fs-aba-resultados .fs-numero", "Pedidos/TOs"],
    ["bm-35", "#fs-aba-resultados .fs-numero", "Motoristas"],
    ["bm-36", "#fs-aba-resultados .fs-numero", "Reutilização"],
    ["bm-37", "#fs-aba-resultados .fs-numero", "Socorros"],
    ["bm-38", ".fs-nota"],
    ["bm-39", ".fs-grafico", "% de ATs com ofensor"],
    ["bm-40", ".fs-grafico", "ATs"],
    ["bm-41", ".fs-grafico", "Pedidos/TOs"],
    ["bm-42", ".fs-grafico", "Motoristas ativos"],
    ["bm-43", ".fs-grafico", "Reutilização"],
    ["bm-44", ".fs-grafico", "Socorros"],
    ["bm-45", ".fs-grafico", "Média de ATs por dia da semana"],
    ["bm-46", ".fs-grafico", "Participação por Agency"],
    ["bm-47", "#fs-aba-resultados .fs-secao", "Ofensores no período"],
    ["bm-48", "#fs-aba-resultados .fs-secao", "Agencies"],
    ["bm-49", "#fs-aba-resultados .fs-secao", "Por dia", "Por semana", "Por mês"],
    ["bm-50", ".fs-busca"],
    ["bm-51", "#fs-resultado > .fs-faixa"],
    ["bm-52", ".fs-copiar"],
    ["bm-53", "#fs-aba-resultados .fs-faixa"],
    ["bm-54", ".fs-cartao .fs-taxa"],
    ["bm-55", ".fs-cartao .fs-barra"],
    ["bm-56", ".fs-cartao-rodape"],
  ];

  FS.miniApps.push({
    nome: "Block Monitor",
    descricao: "Ofensores e resultados da operação",
    icone: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z"/><path d="M12 7.5v5.5M12 16.4v.1"/></svg>`,
    abrir: abrirBlockMonitor,
    tutorial: [
      ["Baixe os arquivos", "No SPX, exporte as atribuições (ATs) dos dias que quer ver. Na planilha de ofensores, abra a aba top_10 e use Arquivo > Fazer download > CSV."],
      ["Solte os arquivos", "Arraste tudo junto para a janela. Pode ser CSV ou ZIP, um ou vários. Se a mesma AT estiver em dois arquivos, vale o mais recente."],
      ["Veja o dia em Operação", "Escolha a data. O número vermelho mostra quantos ofensores há no dia. Abaixo ficam os cartões de cada ofensor e as tabelas, que abrem com um clique."],
      ["Veja a evolução em Resultados", "Escolha o período e agrupe por dia, semana ou mês. Coluna mais clara é semana ou mês incompleto. Dá para carregar cerca de 3 meses de uma vez."],
      ["Filtre", "Hub e Agency valem para as duas abas. Tabelas com mais de 10 linhas têm busca."],
    ],
    significados: SIGNIFICADOS,
    codigos: CODIGOS,
  });
})();
