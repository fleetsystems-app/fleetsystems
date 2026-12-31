// Mini app Block Monitor: ofensores escalados e resultados da operação.
// Lê os arquivos do SPX (CSV ou ZIP) no próprio navegador. Nada deles é enviado nem guardado.
// A lista de ofensores vem da planilha do Google, só leitura, com o login de quem usa.
(function () {
  const FS = window.FleetSystems;
  const {
    lerArquivos, lerTitulos, areaDeArquivos, Falha,
    leitorCsv, informado, dataBr, paraData, somarAoDia, diaDaSemana, MESES,
    SEMANA, grupoDoDia, n, pct, pct1, decimal, plural,
    criar, graficoBarras, comDica, escolhaUnica,
  } = FS;

  // ---------------------------------------------------------------- ofensores (Google)

  // Estes códigos são públicos. Quem protege a planilha é o compartilhamento dela
  const CLIENTE = "168419481459-vu607ouu50b6kchp9kis9f5movi68d5g.apps.googleusercontent.com";
  const PLANILHA = "1cdoU-mRRs0nY3EZi_c2N5aLS5-EZAeMP7wEB57NgpbU";
  const SO_LEITURA = "https://www.googleapis.com/auth/spreadsheets.readonly";

  let programa = null; // login do Google, carregado só no primeiro clique
  let acesso = null;   // { token, venceEm }, só na memória

  function carregarPrograma() {
    programa = programa || new Promise((ok, erro) => {
      const script = criar("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.onload = ok;
      script.onerror = () => { programa = null; script.remove(); erro(new Falha("o login do Google não abriu. Confira a internet e tente de novo.")); };
      document.head.appendChild(script);
    });
    return programa;
  }

  async function pedirAcesso() {
    if (acesso && acesso.venceEm > Date.now()) return;
    await carregarPrograma();
    const resposta = await new Promise((ok, erro) => {
      window.google.accounts.oauth2.initTokenClient({
        client_id: CLIENTE, scope: SO_LEITURA, include_granted_scopes: false, callback: ok,
        error_callback: ({ type }) => erro(new Falha(type === "popup_failed_to_open"
          ? "o navegador bloqueou a janela do Google. Libere os pop-ups e tente de novo."
          : "o login não foi concluído. Tente de novo.")),
      }).requestAccessToken({ prompt: "" });
    });
    if (resposta.error) throw new Falha("o Google não liberou o acesso. Tente de novo com a conta da empresa.");
    if (!String(resposta.scope).split(" ").includes(SO_LEITURA)) throw new Falha("falta a permissão para ver planilhas. Tente de novo e marque essa opção.");
    acesso = { token: resposta.access_token, venceEm: Date.now() + (resposta.expires_in - 60) * 1000 };
  }

  async function lerPlanilha(aba, colunas, sentido = "ROWS") {
    const endereco = `https://sheets.googleapis.com/v4/spreadsheets/${PLANILHA}/values/${encodeURIComponent(`'${aba}'!${colunas}`)}` +
      `?valueRenderOption=UNFORMATTED_VALUE&majorDimension=${sentido}&fields=values`;
    let resposta, corpo;
    try {
      resposta = await fetch(endereco, {
        headers: { Authorization: "Bearer " + acesso.token }, credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(60000),
      });
      corpo = await resposta.json();
    } catch (erro) {
      throw new Falha("o Google não respondeu. Confira a internet e tente de novo.");
    }
    if (resposta.ok) return corpo.values || [];
    if (resposta.status === 401) { acesso = null; throw new Falha("o acesso ao Google venceu. Tente de novo."); }
    if (resposta.status === 403) {
      throw new Falha(JSON.stringify(corpo).includes("SERVICE_DISABLED") ? "a Google Sheets API está desativada no projeto do Google."
        : "sua conta não tem acesso à planilha de ofensores.");
    }
    if (resposta.status === 404) throw new Falha("a planilha de ofensores não foi encontrada.");
    if (resposta.status === 400) throw new Falha(`a aba ${aba} não foi encontrada na planilha.`);
    throw new Falha("o Google está com problema agora. Tente de novo em instantes.");
  }

  // Último dia com dados na ETL_1, de onde a top_10 é calculada: AAAAMMDD ou null.
  // O Google manda a data como número de dias desde 30/12/1899
  function ultimoDia(valores) {
    let maior = "";
    const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    for (const v of valores) {
      let dia = "";
      if (typeof v === "number") { if (v > 40000 && v < 80000) dia = somarAoDia("18991230", Math.floor(v)); }
      else {
        const br = String(v).match(/^(\d\d)\/(\d\d)\/(\d{4})/), iso = String(v).match(/^(\d{4})-(\d\d)-(\d\d)/);
        dia = br ? br[3] + br[2] + br[1] : iso ? iso[1] + iso[2] + iso[3] : "";
      }
      if (dia > maior && dia <= amanha) maior = dia;
    }
    return maior || null;
  }

  // Linha "Ofensores", acima da área de importar. aoMudar(top) avisa que há lista nova
  function linhaDeOfensores(aoMudar) {
    const linha = criar("div", "fs-controles"), texto = criar("span", "fs-discreto"), botao = criar("button", "fs-copiar");
    linha.id = "fs-lista-ofensores";
    texto.setAttribute("role", "status");
    botao.type = "button";
    linha.append(criar("strong", "", "Ofensores"), texto, botao);
    let lida = null; // { quantos, hora, dia }. dia: undefined enquanto busca, null se não achou
    let vez = 0;

    function escrever(aviso, acao, ocupado = false) {
      const dia = lida && (lida.dia === undefined ? "buscando…" : lida.dia ? dataBr(lida.dia) : "não encontrada");
      const atual = lida ? `✓ ${plural(lida.quantos, "ofensor", "ofensores")} · Última atualização: ${dia} · Lido às ${lida.hora}` : "";
      texto.textContent = [aviso, atual].filter(Boolean).join(" · ");
      comDica(texto, lida ? "Última atualização é o último dia com dados na planilha (aba ETL_1)." : "A lista vem da aba top_10 da planilha, só leitura.");
      botao.textContent = acao;
      botao.disabled = ocupado;
      linha.setAttribute("aria-busy", ocupado);
    }
    // Se uma atualização falha, a lista já lida continua valendo
    async function conectar() {
      const minha = ++vez;
      try {
        // O botão continua ativo: se a janela do Google se perder, dá para abrir outra
        if (!acesso || acesso.venceEm <= Date.now()) escrever("Aguardando o login do Google…", "Abrir de novo");
        await pedirAcesso();
        if (minha !== vez) return;
        escrever("Lendo a lista…", "Aguarde", true);
        const top = lerTop(await lerPlanilha("top_10", "A:H"));
        lida = { quantos: top.size, hora: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) };
        escrever("", "Aguarde", true);
        aoMudar(top);
        try { lida.dia = ultimoDia((await lerPlanilha("ETL_1", "A2:A", "COLUMNS"))[0] || []); } catch (erro) { lida.dia = null; }
        escrever("", "Atualizar");
      } catch (erro) {
        if (minha !== vez) return;
        escrever("Não foi possível ler: " + (erro instanceof Falha ? erro.message : "erro inesperado."), "Tentar de novo");
      }
    }
    botao.addEventListener("click", conectar);
    escrever("Não conectado", "Conectar ao Google");
    return linha;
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

  // Linhas da aba top_10, com os títulos na primeira
  function lerTop([titulos = [], ...valores]) {
    const nomes = titulos.map((t) => String(t).trim().replace(/\s+/g, " ").replace(/:$/, "").toLowerCase());
    const colunas = Object.entries({
      driver: ["driver id"],
      dias: ["dias trabalhados"],
      total: ["total ats"],
      abaixo: ["ats < 95% no d0", "ats ruins"],
    }).map(([apelido, aceitos]) => {
      const achados = nomes.flatMap((t, i) => (aceitos.includes(t) ? [i] : []));
      if (achados.length !== 1) throw new Falha(`a coluna "${aceitos[0]}" está ausente ou repetida na aba top_10.`);
      return [apelido, achados[0]];
    });
    const texto = (v) => String(v === undefined ? "" : v).trim();
    const linhas = valores.filter((l) => l.some((v) => texto(v))).map((l) => Object.fromEntries(colunas.map(([apelido, i]) => [apelido, texto(l[i])])));
    const top = new Map();
    for (const linha of linhas) {
      const { id } = lerDriver(linha.driver);
      if (!id) throw new Falha("há um Driver ID vazio ou inválido na aba top_10.");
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

  // Sem a lista ("lista" nula), os números do SPX valem e os ofensores ficam não verificados
  function analisar(ats, lista) {
    const top = lista || new Map();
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
      if (!at.comparada || !lista) continue;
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
      verificada: !!lista,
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
    soma.verificada = analises.every(({ r }) => r.verificada);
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
  const SEM_LISTA = "Ofensores não verificados", CONECTE = "conecte ao Google para conferir";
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
    } else if (!r.verificada) {
      classe = "fs-atencao"; aviso = SEM_LISTA; detalhes.push(CONECTE);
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

    const comOfensor = (g) => (r.verificada ? n(g.comOfensor) : "–");
    const resumo = criar("div", "fs-resumo");
    const fora = (q, porque) => (q ? `${plural(q, "AT", "ATs")} ${porque}` : "");
    resumo.append(
      numero("ATs", n(r.ats.length), r.verificada ? `${n(r.comparadas)} verificadas (Assigned e Complete).` : ""),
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
      r.agencies.map((a) => [a.nome, n(a.ats), comOfensor(a), n(a.reutilizacoes), n(a.socorros), n(a.semMotorista), n(a.abertas), n(a.pedidos),
        decimal(a.comPedidos ? a.pedidos / a.comPedidos : null)])));
    for (const [titulo, grupos] of [["Regiões", r.regioes], ["Veículos", r.veiculos], ["Status", r.status]]) {
      if (grupos.length === 1 && grupos[0].nome === "Não informado") continue; // coluna ausente ou vazia
      secao(titulo, grupos.length, tabela([titulo === "Status" ? "Status" : titulo === "Regiões" ? "Região" : "Veículo", "ATs", "% das ATs", "Ofensores", "Reutilização", "Socorros", "Pedidos/TOs"],
        grupos.map((g) => [g.nome, n(g.ats), pct1(g.ats, r.ats.length), comOfensor(g), n(g.reutilizacoes), n(g.socorros), n(g.pedidos)])));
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

    const comOfensor = (g) => (total.verificada ? n(g.comOfensor) : "–");
    const parteComOfensor = (g) => (total.verificada ? pct1(g.comOfensor, g.comparadas) : "–");
    if (!total.verificada) {
      const faixa = criar("div", "fs-faixa fs-atencao");
      faixa.setAttribute("role", "status");
      faixa.append(criar("strong", "", SEM_LISTA), criar("span", "", CONECTE));
      area.appendChild(faixa);
    }

    // Variação contra o período anterior. Só o ofensor tem lado bom e ruim
    function variacao(campo) {
      if (!anterior || !anterior[campo]) return null;
      const v = total[campo] / anterior[campo] - 1;
      return criar("em", "", `${v > 0 ? "▲" : v < 0 ? "▼" : "="} ${Math.abs(v).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 })}`);
    }
    function variacaoOfensor() {
      if (!total.verificada || !anterior || !anterior.comparadas || !total.comparadas) return null;
      const v = (total.comOfensor / total.comparadas - anterior.comOfensor / anterior.comparadas) * 100;
      const texto = Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
      const igual = texto === "0";
      return criar("em", igual ? "" : v > 0 ? "fs-pior" : "fs-melhor", `${igual ? "=" : v > 0 ? "▲" : "▼"} ${texto} p.p.`);
    }
    const resumo = criar("div", "fs-resumo");
    resumo.append(
      numero("ATs com ofensor", parteComOfensor(total),
        total.verificada ? `${n(total.comOfensor)} de ${n(total.comparadas)} ATs verificadas.` : "", variacaoOfensor()),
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
      ...(!total.verificada ? [] : [graficoColunas("% de ATs com ofensor", serie((s) => (s.comparadas ? s.comOfensor / s.comparadas : null),
        (s) => `${pct1(s.comOfensor, s.comparadas)} (${n(s.comOfensor)} de ${n(s.comparadas)})`), { formato: porcento, classe: "fs-vermelho" })]),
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
      dica: [a.nome, plural(a.ats, "AT", "ATs"), ...(total.verificada ? [`${parteComOfensor(a)} com ofensor`] : [])],
    }))));
    area.appendChild(graficos);

    if (total.ofensores.length) {
      secao("Ofensores no período", total.ofensores.length, tabela(["Motorista", "Driver ID", "Agency", "ATs", "Dias", "ATs ruins"],
        total.ofensores.map((o) => [o.nome || "-", o.id, [...o.agencies].join(", "), n(o.ats), n(o.dias.size),
          pct(o.historico.abaixo, o.historico.total)])), true);
    }
    secao("Agencies", agencies.length, tabela(["Agency", "ATs", "% das ATs", "Pedidos/TOs", "Com ofensor", "% com ofensor", "Reutilização", "Socorros", "Sem motorista", "Em aberto"],
      agencies.map((a) => [a.nome, n(a.ats), pct1(a.ats, total.ats.length), n(a.pedidos), comOfensor(a), parteComOfensor(a),
        n(a.reutilizacoes), n(a.socorros), n(a.semMotorista), n(a.abertas)])));
    secao({ dia: "Por dia", semana: "Por semana", mes: "Por mês" }[tipo], lista.length,
      tabela(["Período", "ATs", "Pedidos/TOs", "Motoristas", "Reutilização", "Socorros", "Com ofensor", "% com ofensor"],
        lista.map(({ nome, parcial, soma: s }) => [nome + (parcial ? " (incompleto)" : ""), n(s.ats.length), n(s.pedidos), n(s.motoristas),
          n(s.reutilizacoes), n(s.socorros), comOfensor(s), parteComOfensor(s)])));
  }

  // Monta abas e filtros com o que existe nos arquivos e refaz a análise a cada troca.
  // Devolve a função que troca a lista de ofensores sem perder os filtros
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
        botao.dataset.dica = `${plural(r.ats.length, "AT", "ATs")}, ${r.verificada ? plural(pessoas, "ofensor", "ofensores") : SEM_LISTA.toLowerCase()}` +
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
    return (nova) => { if (area.contains(barra)) { top = nova; analisarTudo(); } };
  }

  // ---------------------------------------------------------------- Block Monitor

  // Descobre pelas colunas se o arquivo é do SPX. O nome não importa
  async function reconhecer(arquivo) {
    if (/\.xlsx?$/i.test(arquivo.name)) return { motivo: "é do Excel. Use CSV." };
    try {
      const { titulos } = await lerTitulos(arquivo);
      if (titulos.includes("task id")) return { tipo: "spx" };
      return { motivo: "não é a exportação de ATs do SPX." };
    } catch (erro) {
      return erro instanceof Falha ? { motivo: erro.message, tecnico: erro.tecnico } : { motivo: "não foi possível ler." };
    }
  }

  function abrirBlockMonitor(painel, janela) {
    let top = null, trocarLista = () => {};
    areaDeArquivos(painel, janela, {
      nome: "Block Monitor",
      dica: "Solte ou clique para escolher. SPX em CSV ou ZIP, um ou mais. Tudo é lido só neste navegador.",
      chamar: () => "Solte aqui o arquivo do SPX",
      esperados: [
        { tipo: "spx", rotulo: "SPX", arquivo: "br_assignment_task", colunas: ["Task ID", "Driver ID", "Agency", "Status"], varios: true },
      ],
      reconhecer,
      async processar({ spx }, { etapa, progresso, velha }) {
        etapa("leitura do SPX");
        const lido = await lerArquivos(spx,
          { criarLeitor: leitorDeAts, rotulo: "Arquivo do SPX", vazio: "não há ATs nos arquivos escolhidos." }, progresso, velha);
        const quando = (f) => new Date(f.lastModified).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
        const dica = lido.csvs > 1
          ? `${lido.repetidas} AT(s) repetida(s) entre os arquivos: vale a do mais recente. Ordem: ${lido.ordem.map((f) => `${f.name} (${quando(f)})`).join(", ")}.`
          : "";
        return { mostrar: (area, falhou) => { trocarLista = mostrarComFiltros(area, lido.itens, top, falhou); }, dicas: { spx: dica } };
      },
    });
    // Pela data de entrega, o SPX exporta só parte das ATs
    const lembrete = criar("div", "fs-faixa fs-atencao");
    lembrete.id = "fs-lembrete";
    lembrete.append(criar("strong", "", "No SPX, exporte as ATs pela data de criação"),
      criar("span", "", "Pela data de entrega, o arquivo vem incompleto."));
    painel.querySelector("#fs-soltar").after(lembrete);
    painel.prepend(linhaDeOfensores((nova) => { top = nova; trocarLista(nova); }));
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
    ["bm-52", ".fs-diagnostico .fs-copiar"],
    ["bm-53", "#fs-aba-resultados .fs-faixa"],
    ["bm-54", ".fs-cartao .fs-taxa"],
    ["bm-55", ".fs-cartao .fs-barra"],
    ["bm-56", ".fs-cartao-rodape"],
    ["bm-57", "#fs-esperados"],
    ["bm-58", "#fs-ignorados"],
    ["bm-59", "#fs-lista-ofensores"],
    ["bm-60", "#fs-lista-ofensores .fs-copiar"],
    ["bm-61", "#fs-lembrete"],
  ];

  FS.miniApps.push({
    nome: "Block Monitor",
    descricao: "Ofensores e resultados da operação",
    cores: ["#ff8a4c", "#e0301e"],
    icone: `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fs-cheio" d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z"/><circle class="fs-fundo" cx="12" cy="9.4" r="2.6"/><path class="fs-fundo" d="M7.2 17.2c.5-2.8 2.4-4.2 4.8-4.2s4.3 1.4 4.8 4.2c-1.3 1.6-2.9 2.7-4.8 3.5-1.9-.8-3.5-1.9-4.8-3.5z"/></svg>`,
    abrir: abrirBlockMonitor,
    tutorial: [
      ["Conecte ao Google", "Clique em Conectar ao Google e escolha a conta da empresa. A lista de ofensores é lida sozinha, e a data mostra até quando ela tem dados."],
      ["Solte o arquivo do SPX", "Exporte as atribuições (ATs) dos dias que quer ver e arraste para a janela. Pode ser CSV ou ZIP, um ou vários. Se a mesma AT estiver em dois arquivos, vale o mais recente."],
      ["Veja o dia em Operação", "Escolha a data. O número vermelho mostra quantos ofensores há no dia. Abaixo ficam os cartões de cada ofensor e as tabelas, que abrem com um clique."],
      ["Veja a evolução em Resultados", "Escolha o período e agrupe por dia, semana ou mês. Coluna mais clara é semana ou mês incompleto. Dá para carregar cerca de 3 meses de uma vez."],
      ["Filtre", "Hub e Agency valem para as duas abas. Tabelas com mais de 10 linhas têm busca."],
    ],
    significados: SIGNIFICADOS,
    codigos: CODIGOS,
  });
})();
