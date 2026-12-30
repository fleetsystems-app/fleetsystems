// Mini app Atrasos: motoristas que mais chegam atrasados para o carregamento.
// Lê os arquivos (CSV ou ZIP) no próprio navegador. Nada é enviado nem guardado.
(function () {
  const FS = window.FleetSystems;
  const {
    Falha, lerArquivos, lerTitulos, areaDeArquivos, leitorCsv, dataBr, somarAoDia, n, pct, decimal, plural, informado,
    semAcento, criar, comDica, escolhaUnica,
  } = FS;

  // ---------------------------------------------------------------- horário planejado

  const minutos = (hora) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
  const horario = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const INICIO = { manha: minutos("04:45"), tarde: minutos("09:30") };
  const ENTRE_ONDAS = 20; // minutos entre uma Rua e a próxima
  const MANHA_ATE = minutos("08:00"); // convocação que começa antes disso é da manhã
  const TROCA = minutos("08:45"); // separa as chegadas de quem carrega de manhã e à tarde
  const NOME_TURNO = { manha: "Manhã", tarde: "Tarde" };

  // Horário de cada Rua. De manhã, a Rua A começa às 04:45. À tarde, a primeira Rua
  // completa começa às 09:30, junto com o resto da Rua que começou de manhã
  function horarioDasRuas(turno, ruas, ruasDaManha) {
    if (turno === "manha") return new Map(ruas.map((r) => [r, INICIO.manha + ENTRE_ONDAS * (r.charCodeAt(0) - 65)]));
    const completas = ruas.filter((r) => !ruasDaManha.has(r));
    return new Map(ruas.map((r) => [r, INICIO.tarde + ENTRE_ONDAS * Math.max(0, completas.indexOf(r))]));
  }

  // ---------------------------------------------------------------- leitura

  const formato = (nome) => new Falha(`a coluna "${nome}" tem um valor fora do formato esperado.`);
  const nomeIgual = (nome) => semAcento(nome).replace(/\s+/g, " ").trim();

  function leitorDeAts(itens) {
    return leitorCsv({ at: ["task id"], rota: ["corridor-cage/route"], agency: ["agency"] }, ({ at, rota, agency }) => {
      if (itens.has(at)) return;
      if (!/^AT\d{8}[A-Za-z0-9]*$/.test(at)) throw formato("Task ID");
      const rua = rota.match(/^([A-Z])-/i);
      itens.set(at, structuredClone({ at, agency: agency || "", rua: rua ? rua[1].toUpperCase() : "" }));
    }, ["agency"]);
  }

  function leitorDeConvocacoes(itens) {
    return leitorCsv({
      codigo: ["notification id"], janela: ["call-up time slot"], motorista: ["driver"],
      at: ["at id"], status: ["status"], quando: ["accepted/declined time"],
    }, (linha) => {
      if (linha.status !== "Accepted" || itens.has(linha.codigo)) return;
      const janela = linha.janela.match(/^(\d{4})-(\d\d)-(\d\d) (\d\d:\d\d)/), motorista = linha.motorista.match(/^\[(\d+)\]\s*(.+)$/);
      if (!janela) throw formato("Call-up Time Slot");
      if (!motorista) throw formato("Driver");
      itens.set(linha.codigo, structuredClone({
        at: linha.at, quando: linha.quando, id: motorista[1], nome: motorista[2],
        dia: janela[1] + janela[2] + janela[3], turno: minutos(janela[4]) < MANHA_ATE ? "manha" : "tarde",
      }));
    });
  }

  // O que interessa em cada visita à fila, com o apelido usado nas regras
  const ACOES = {
    "Create": "chegada", "Assign": "chamado", "Remove Assigned Dock": "retirada",
    "Remove": "removido", "Occupy": "mesa", "Release": "saida",
  };
  function leitorDaFila(itens) {
    return leitorCsv({
      fila: ["queue id"], nome: ["driver id/name"], acao: ["action"], quando: ["update time"],
    }, ({ fila, nome, acao, quando }) => {
      if (!ACOES[acao]) return;
      const hora = quando.match(/^(\d{4})[-/](\d\d)[-/](\d\d) (\d\d:\d\d)/);
      if (!hora) throw formato("Update Time");
      itens.set(`${fila}|${acao}|${quando}`, structuredClone({
        fila, acao, nome: nomeIgual(nome), dia: hora[1] + hora[2] + hora[3], minuto: minutos(hora[4]),
      }));
    });
  }

  // ---------------------------------------------------------------- regras

  // Junta as linhas da fila: uma visita por Queue ID, com a primeira hora de cada ação
  function montarVisitas(linhas) {
    const visitas = new Map();
    for (const { fila, acao, nome, dia, minuto } of linhas) {
      if (!visitas.has(fila)) visitas.set(fila, { nome });
      const v = visitas.get(fila), campo = ACOES[acao];
      if (campo === "chegada" && (!v.dia || dia < v.dia)) v.dia = dia;
      if (v[campo] === undefined || minuto < v[campo]) v[campo] = minuto;
    }
    const porDia = new Map();
    for (const v of visitas.values()) {
      if (v.dia === undefined) continue;
      if (!porDia.has(v.dia)) porDia.set(v.dia, []);
      porDia.get(v.dia).push(v);
    }
    return porDia;
  }

  // Um turno de um dia. Cada motorista conta uma vez, pela Rua mais cedo dele
  function analisarTurno(dia, turno, rotas, outroTurno, visitas) {
    const ruas = [...new Set(rotas.map((r) => r.rua).filter(Boolean))].sort();
    const planejado = horarioDasRuas(turno, ruas, new Set(outroTurno.map((r) => r.rua)));
    const noOutro = new Set(outroTurno.map((r) => r.id));
    const idsDoNome = new Map();
    for (const r of [...rotas, ...outroTurno]) {
      const nome = nomeIgual(r.nome);
      if (!idsDoNome.has(nome)) idsDoNome.set(nome, new Set());
      idsDoNome.get(nome).add(r.id);
    }
    const porMotorista = new Map();
    for (const r of rotas) {
      if (!porMotorista.has(r.id)) porMotorista.set(r.id, []);
      porMotorista.get(r.id).push(r);
    }

    const chegadas = [], naoConfirmadas = [];
    for (const [id, suas] of porMotorista) {
      const { nome } = suas[0], igual = nomeIgual(nome);
      const comRua = suas.filter((r) => r.rua).sort((a, b) => planejado.get(a.rua) - planejado.get(b.rua));
      const duvida = (motivo) => naoConfirmadas.push({ dia, turno, id, nome, at: suas[0].at, motivo });
      if (!comRua.length) { duvida(suas[0].achada ? "AT sem Rua" : "AT fora do arquivo de ATs"); continue; }
      if (idsDoNome.get(igual).size > 1) { duvida("Dois motoristas com o mesmo nome"); continue; }
      const suasVisitas = visitas.filter((v) => v.nome === igual && (!noOutro.has(id) || (v.chegada < TROCA) === (turno === "manha")))
        .sort((a, b) => a.chegada - b.chegada);
      if (!suasVisitas.length) { duvida("Sem chegada na fila"); continue; }
      chegadas.push({ dia, turno, id, nome, at: comRua[0].at, rua: comRua[0].rua, onda: planejado.get(comRua[0].rua), chegada: suasVisitas[0].chegada, mesa: suasVisitas[0].mesa,
        reutilizacao: turno === "tarde" && noOutro.has(id), saiuDeManha: null });
      const daManha = turno === "tarde" && noOutro.has(id)
        ? visitas.filter((v) => v.nome === igual && v.chegada < TROCA && v.saida !== undefined).sort((a, b) => a.chegada - b.chegada)[0] : null;
      if (daManha) chegadas[chegadas.length - 1].saiuDeManha = daManha.saida;
    }

    // Se a operação começou tarde com motorista esperando, todas as ondas andam junto.
    // Sem ninguém esperando, a demora foi por falta de motorista e nada anda
    const mesas = chegadas.map((c) => c.mesa).filter((m) => m !== undefined);
    const base = INICIO[turno];
    const inicio = mesas.length ? Math.min(...mesas) : null, fim = mesas.length ? Math.max(...mesas) : null;
    const esperando = chegadas.filter((c) => c.chegada <= base && (c.mesa === undefined || c.mesa > base)).length;
    const andou = inicio !== null && esperando ? Math.max(0, inicio - base) : 0;
    for (const c of chegadas) {
      c.horario = c.onda + andou;
      c.atraso = Math.max(0, c.chegada - c.horario);
      c.parada = 0;
    }

    // Equipe parada: minutos sem ninguém na fila em que o motorista já devia ter chegado
    const parada = { todos: 0, primeira: 0, reutilizacao: 0 }; // cada minuto conta uma vez por visão
    if (inicio !== null) {
      const naFila = visitas.filter((v) => v.mesa !== undefined), atrasados = chegadas.filter((c) => c.atraso);
      for (let m = base + andou; m < fim; m++) {
        if (naFila.some((v) => v.chegada <= m && m < v.mesa)) continue;
        const faltam = atrasados.filter((c) => c.horario <= m && m < c.chegada);
        for (const c of faltam) c.parada++;
        if (faltam.length) parada.todos++;
        if (faltam.some((c) => !c.reutilizacao)) parada.primeira++;
        if (faltam.some((c) => c.reutilizacao)) parada.reutilizacao++;
      }
    }
    return { dia, turno, ruas, base, inicio, esperando, andou, chegadas, naoConfirmadas, parada };
  }

  // Fantasma: entrou na fila, foi chamado ou removido e não carregou mais no dia.
  // Ausente: foi chamado, perdeu a mesa e carregou depois
  function acharSinais(visitas, idDoNome) {
    const sinais = [];
    for (const [dia, doDia] of visitas) {
      for (const v of doDia) {
        const perdeu = v.retirada !== undefined || v.removido !== undefined;
        const voltou = doDia.some((o) => o.nome === v.nome && o.mesa !== undefined && o.chegada >= v.chegada);
        const fantasma = v.mesa === undefined && perdeu && !voltou;
        const ausente = v.mesa !== undefined && v.retirada !== undefined && v.retirada <= v.mesa;
        if (!fantasma && !ausente) continue;
        const { id, nome } = idDoNome.get(v.nome) || { id: "-", nome: v.nome.toUpperCase() };
        sinais.push({ ...v, dia, id, nome, fantasma, espera: ausente && v.chamado !== undefined ? v.mesa - v.chamado : null });
      }
    }
    return sinais.sort((a, b) => b.dia.localeCompare(a.dia) || a.chegada - b.chegada);
  }

  // Quem está convocado nos dias depois da fila. Se não houver, vale o último dia dela
  function montarEscala(rotas, ultimoDaFila) {
    const futuras = rotas.filter((r) => r.dia > ultimoDaFila);
    const porDia = new Map();
    for (const r of futuras.length ? futuras : rotas.filter((x) => x.dia === ultimoDaFila)) {
      if (!porDia.has(r.dia)) porDia.set(r.dia, []);
      porDia.get(r.dia).push(r);
    }
    return new Map([...porDia].sort(([a], [b]) => a.localeCompare(b)).map(([dia, doDia]) => {
      const daManha = doDia.filter((r) => r.turno === "manha"), daTarde = doDia.filter((r) => r.turno === "tarde");
      const ruas = (lista) => [...new Set(lista.map((r) => r.rua).filter(Boolean))].sort();
      const ondas = { manha: horarioDasRuas("manha", ruas(daManha)), tarde: horarioDasRuas("tarde", ruas(daTarde), new Set(ruas(daManha))) };
      const cedo = new Set(daManha.map((r) => r.id));
      return [dia, doDia.map((r) => ({ ...r, horario: r.rua ? ondas[r.turno].get(r.rua) : null, reutilizacao: r.turno === "tarde" && cedo.has(r.id) }))];
    }));
  }

  // Atrasos só dos dias completos, que estão nos três arquivos. "cobertura" diz os
  // dias de cada arquivo, para a tela mostrar o que falta
  function analisar(ats, convocacoes, linhasDaFila) {
    const porAt = new Map(ats.map((a) => [a.at, a]));
    const diasDasAts = new Set(ats.map((a) => a.at.slice(2, 10)));
    const visitas = montarVisitas(linhasDaFila);
    const ultima = new Map(); // AT convocada mais de uma vez: vale o último aceite
    for (const c of convocacoes) if (!ultima.has(c.at) || c.quando > ultima.get(c.at).quando) ultima.set(c.at, c);

    const rotas = [...ultima.values()].map((c) => {
      const at = porAt.get(c.at);
      return { ...c, rua: at ? at.rua : "", agency: at ? at.agency : "", achada: !!at };
    });
    const dias = new Map();
    for (const c of rotas) {
      if (!diasDasAts.has(c.dia) || !visitas.has(c.dia)) continue;
      if (!dias.has(c.dia)) dias.set(c.dia, { manha: [], tarde: [] });
      dias.get(c.dia)[c.turno].push(c);
    }
    const turnos = [...dias.keys()].sort().flatMap((dia) => {
      const { manha, tarde } = dias.get(dia);
      return [["manha", manha, tarde], ["tarde", tarde, manha]].filter(([, rotas]) => rotas.length)
        .map(([turno, rotas, outras]) => analisarTurno(dia, turno, rotas, outras, visitas.get(dia)));
    });
    // A fila só traz o nome. Com dois IDs para o mesmo nome, o ID fica de fora
    const idDoNome = new Map();
    for (const { id, nome } of rotas) {
      const igual = nomeIgual(nome), anterior = idDoNome.get(igual);
      idDoNome.set(igual, { nome, id: anterior && anterior.id !== id ? "-" : id });
    }
    const diasDaFila = [...visitas.keys()].sort();
    const cobertura = { ats: diasDasAts, convocacao: new Set(rotas.map((r) => r.dia)), fila: new Set(diasDaFila) };
    return { turnos, cobertura, sinais: acharSinais(visitas, idDoNome), escala: montarEscala(rotas, diasDaFila[diasDaFila.length - 1]) };
  }

  // Visões do ranking: 1ª viagem do dia, reutilização (volta para carregar à tarde) ou todas
  const VISOES = { primeira: (c) => !c.reutilizacao, reutilizacao: (c) => c.reutilizacao, todos: () => true };
  const QUANTOS_OFENSORES = 10;

  function montarRanking(turnos, visao) {
    const motoristas = new Map();
    for (const c of turnos.flatMap((t) => t.chegadas).filter(VISOES[visao])) {
      if (!motoristas.has(c.id)) motoristas.set(c.id, { id: c.id, nome: c.nome, minutos: 0, atrasos: 0, chegadas: 0, parada: 0, pior: null });
      const m = motoristas.get(c.id);
      m.chegadas++;
      m.minutos += c.atraso;
      m.parada += c.parada;
      if (c.atraso) m.atrasos++;
      if (c.atraso && (!m.pior || c.atraso > m.pior.atraso)) m.pior = c;
    }
    return [...motoristas.values()].filter((m) => m.atrasos)
      .sort((a, b) => b.minutos - a.minutos || b.parada - a.parada || a.nome.localeCompare(b.nome));
  }

  // ---------------------------------------------------------------- tela

  const SIGNIFICADOS = {
    "Minutos de atraso": "Soma da chegada na fila menos o horário da onda da Rua. Chegar cedo conta zero e não desconta outros atrasos.",
    "Chegadas atrasadas": "Chegadas depois do horário da onda, entre todas as que foram encontradas na fila.",
    "Motoristas com atraso": "Motoristas diferentes com pelo menos um atraso no período.",
    "Equipe parada": "Minutos com a fila vazia em que o motorista já devia ter chegado. Se faltam vários, o minuto conta para cada um deles no ranking e uma vez no total.",
    "Não confirmadas": "Rotas em que não deu para comparar o horário com a chegada. Não contam como atraso.",
    "Horário da onda": "Manhã: Rua A 04:45, B 05:05 e assim por diante, de 20 em 20 minutos. Tarde: a primeira Rua completa às 09:30, junto com o resto da manhã.",
    "Reutilização": "Motorista que carregou de manhã e volta para carregar à tarde no mesmo dia.",
    "Tempo até voltar": "Da saída da mesa de manhã até entrar na fila à tarde. Metade levou menos, metade levou mais.",
    "Fantasmas": "Entrou na fila, foi chamado ou removido e não carregou mais no dia.",
    "Chamado e ausente": "Foi chamado, perdeu a mesa e só carregou depois. Também pode ser uma troca feita pela equipe.",
    "Espera após o chamado": "Do primeiro chamado até entrar na mesa, nos casos de chamado e ausente. Metade levou menos, metade levou mais.",
    "Ondas andaram": "Se a operação começou tarde com motorista esperando, todas as ondas do turno andam o mesmo tanto.",
  };
  const significado = (nome) => SIGNIFICADOS[{ "Minutos": "Minutos de atraso", "Atrasos": "Chegadas atrasadas", "Ausente": "Chamado e ausente", "Fantasma": "Fantasmas" }[nome] || nome];

  function numero(nome, valor, dica) {
    const item = criar("div", "fs-numero");
    item.append(criar("strong", "", valor), criar("span", "", nome));
    return comDica(item, [significado(nome), dica].filter(Boolean).join(" "));
  }

  const curta = (dia) => dataBr(dia).slice(0, 5);
  const hora = (m) => (m === undefined || m === null ? "-" : horario(m));
  const duracao = (m) => (m === null ? "–" : m < 60 ? `${n(m)} min` : `${Math.floor(m / 60)}h${String(Math.round(m) % 60).padStart(2, "0")}`);
  function mediana(valores) {
    const v = [...valores].sort((a, b) => a - b), meio = Math.floor(v.length / 2);
    return !v.length ? null : v.length % 2 ? v[meio] : Math.round((v[meio - 1] + v[meio]) / 2);
  }
  function faixa(classe, titulo, detalhe) {
    const caixa = criar("div", "fs-faixa " + classe);
    caixa.setAttribute("role", "status");
    caixa.append(criar("strong", "", titulo), criar("span", "", detalhe));
    return caixa;
  }
  const tabela = (titulos, linhas) => FS.tabela(titulos, linhas, significado);
  const vazio = (texto) => criar("p", "fs-vazia", texto);
  const semDiaCompleto = () => faixa("fs-atencao", "Nenhum dia completo nesse período",
    "O atraso precisa das ATs, da convocação e da fila do mesmo dia. Escolha outro período ou adicione o arquivo que falta.");

  // ---- aba Escalados: os maiores ofensores que estão convocados
  // "escolha" guarda o dia aberto, para a troca de período não mexer nele
  function mostrarEscalados(area, { turnos, escala, sinais, cobertura }, escolha) {
    if (!turnos.length) { area.replaceChildren(semDiaCompleto()); return; }
    const ofensores = montarRanking(turnos, "primeira").slice(0, QUANTOS_OFENSORES);
    const posicao = new Map(ofensores.map((m, i) => [m.id, i + 1]));
    const doHistorico = [...new Set(turnos.map((t) => t.dia))];
    const historico = `Histórico de ${curta(doHistorico[0])}` + (doHistorico.length > 1 ? ` a ${curta(doHistorico[doHistorico.length - 1])}` : "");
    const dias = [...escala.keys()];
    if (!dias.length) {
      area.replaceChildren(faixa("fs-atencao", "Nenhum dia para mostrar", "A convocação não tem o último dia da fila nem os seguintes."));
      return;
    }
    const doDia = (dia) => {
      const porId = new Map();
      for (const r of escala.get(dia)) {
        if (!posicao.has(r.id)) continue;
        if (!porId.has(r.id)) porId.set(r.id, []);
        porId.get(r.id).push(r);
      }
      return ofensores.filter((m) => porId.has(m.id)).map((m) => ({ ...m, viagens: porId.get(m.id).sort((a, b) => a.turno.localeCompare(b.turno) || a.horario - b.horario) }));
    };
    function cartao(m) {
      const caixa = criar("div", "fs-cartao"), topo = criar("div", "fs-cartao-topo");
      topo.append(criar("strong", "", m.nome), criar("span", "fs-discreto", posicao.get(m.id) + "º"));
      const taxa = comDica(criar("div", "fs-taxa"), SIGNIFICADOS["Minutos de atraso"] + " Só a 1ª viagem do dia.");
      taxa.append(criar("strong", "", n(m.minutos)), criar("span", "", "min de atraso"));
      const barra = criar("div", "fs-barra"), cheia = criar("div");
      cheia.style.width = (m.atrasos / m.chegadas) * 100 + "%";
      barra.appendChild(cheia);
      const viagens = criar("div", "fs-viagens");
      for (const v of m.viagens) {
        const linha = criar("div", "fs-viagem");
        linha.append(criar("strong", "", hora(v.horario)), criar("span", "", `${NOME_TURNO[v.turno]} · ${v.rua ? "Rua " + v.rua : "sem Rua"}`));
        if (v.reutilizacao) linha.appendChild(comDica(criar("span", "fs-selo", "REUTILIZAÇÃO"), SIGNIFICADOS["Reutilização"]));
        viagens.appendChild(comDica(linha, "Horário planejado da onda. Precisa estar na fila até essa hora."));
      }
      const seus = sinais.filter((s) => s.id === m.id), fantasmas = seus.filter((s) => s.fantasma).length;
      const selos = criar("div", "fs-selos");
      if (fantasmas) selos.appendChild(comDica(criar("span", "fs-selo fs-suave", `Fantasma ${fantasmas}x`), SIGNIFICADOS["Fantasmas"]));
      if (seus.length > fantasmas) selos.appendChild(comDica(criar("span", "fs-selo fs-suave", `Chamado e ausente ${seus.length - fantasmas}x`), SIGNIFICADOS["Chamado e ausente"]));
      const rodape = criar("div", "fs-cartao-rodape");
      rodape.append(criar("span", "", m.viagens.map((v) => v.at).join(", ")), criar("span", "", "ID " + m.id));
      caixa.append(topo, criar("div", "fs-discreto", informado((m.viagens.find((v) => v.agency) || {}).agency)), taxa, barra,
        criar("div", "fs-discreto", `Atrasou em ${n(m.atrasos)} de ${plural(m.chegadas, "chegada", "chegadas")}` + (m.parada ? ` · ${n(m.parada)} min de equipe parada` : "")),
        viagens, ...(selos.children.length ? [selos] : []), rodape);
      return caixa;
    }
    const botoes = criar("div", "fs-dias"), painel = criar("div");
    botoes.setAttribute("role", "group");
    botoes.setAttribute("aria-label", "Data");
    area.replaceChildren(botoes, painel);
    let dia = dias.includes(escolha.dia) ? escolha.dia : dias[dias.length - 1];
    function desenhar() {
      botoes.replaceChildren(...dias.map((d) => {
        const quantos = doDia(d).length;
        const botao = criar("button", "fs-dia" + (d === dia ? " fs-ativo" : ""), curta(d));
        botao.type = "button";
        if (quantos) botao.appendChild(criar("span", "fs-marca", n(quantos)));
        const texto = plural(quantos, "ofensor escalado", "ofensores escalados");
        botao.setAttribute("aria-pressed", d === dia);
        botao.setAttribute("aria-label", `${dataBr(d)}: ${texto}`);
        comDica(botao, texto + ".");
        botao.addEventListener("click", () => { dia = escolha.dia = d; desenhar(); botoes.querySelector(".fs-ativo").focus(); });
        return botao;
      }));
      const lista = doDia(dia);
      const detalhe = `${dataBr(dia)} · ${historico}` + (cobertura.ats.has(dia) ? "" : " · Faltam as ATs desse dia para mostrar a Rua e o horário");
      const aviso = lista.length ? faixa("fs-perigo", plural(lista.length, "ofensor escalado", "ofensores escalados"), detalhe)
        : faixa("fs-ok", "Nenhum ofensor escalado", detalhe);
      const cartoes = criar("div", "fs-ofensores");
      cartoes.append(...lista.map(cartao));
      painel.replaceChildren(aviso, cartoes);
    }
    desenhar();
  }

  // ---- aba Ranking
  function mostrarRanking(area, turnos, abertas, visao) {
    const secao = FS.fazerSecoes(area, abertas, significado);
    if (!turnos.length) { area.appendChild(semDiaCompleto()); return; }
    const ranking = montarRanking(turnos, visao);
    const chegadas = turnos.flatMap((t) => t.chegadas).filter(VISOES[visao]), duvidas = turnos.flatMap((t) => t.naoConfirmadas);
    const atrasadas = chegadas.filter((c) => c.atraso).length;

    const resumo = criar("div", "fs-resumo");
    resumo.append(
      numero("Minutos de atraso", n(ranking.reduce((s, m) => s + m.minutos, 0))),
      numero("Chegadas atrasadas", chegadas.length ? pct(atrasadas, chegadas.length) : "–", `${n(atrasadas)} de ${n(chegadas.length)}.`),
      numero("Motoristas com atraso", n(ranking.length)),
      numero("Equipe parada", n(turnos.reduce((s, t) => s + t.parada[visao], 0)) + " min"),
      numero("Não confirmadas", n(duvidas.length)));
    area.appendChild(resumo);

    secao("Ranking de atrasos", ranking.length, ranking.length
      ? tabela(["Posição", "Motorista", "Driver ID", "Minutos", "Atrasos", "Chegadas", "Média por atraso", "Equipe parada", "Pior dia"],
        ranking.map((m, i) => [n(i + 1), m.nome, m.id, n(m.minutos), n(m.atrasos), n(m.chegadas), decimal(m.minutos / m.atrasos), n(m.parada),
          `${curta(m.pior.dia)}, ${n(m.pior.atraso)} min (Rua ${m.pior.rua}: ${horario(m.pior.horario)}, chegou ${horario(m.pior.chegada)})`]))
      : vazio("Nenhum atraso nesse período."), true);
    secao("Início da operação", turnos.length, tabela(["Dia", "Turno", "Ruas", "Planejado", "Começou", "Esperando", "Ondas andaram", "Equipe parada"],
      turnos.map((t) => [curta(t.dia), NOME_TURNO[t.turno], t.ruas.join(" "), horario(t.base), hora(t.inicio),
        n(t.esperando), n(t.andou) + " min", n(t.parada[visao]) + " min"])));
    if (duvidas.length) {
      secao("Não confirmadas", duvidas.length, tabela(["Dia", "Turno", "Motorista", "Driver ID", "AT", "Motivo"],
        duvidas.map((d) => [curta(d.dia), NOME_TURNO[d.turno], d.nome, d.id, d.at, d.motivo])));
    }
  }

  // ---- aba Reutilização: quem carrega de manhã e volta à tarde
  function mostrarReutilizacao(area, turnos, abertas) {
    const secao = FS.fazerSecoes(area, abertas, significado);
    if (!turnos.length) { area.appendChild(semDiaCompleto()); return; }
    const todas = turnos.flatMap((t) => t.chegadas), viagens = todas.filter(VISOES.reutilizacao);
    if (!viagens.length) {
      area.appendChild(faixa("fs-ok", "Nenhuma reutilização", "Ninguém carregou de manhã e à tarde nesse período."));
      return;
    }
    const minutosDe = (lista) => lista.reduce((s, c) => s + c.atraso, 0);
    const atrasadas = viagens.filter((c) => c.atraso), ranking = montarRanking(turnos, "reutilizacao");
    const voltas = viagens.filter((c) => c.saiuDeManha !== null).map((c) => c.chegada - c.saiuDeManha);
    area.appendChild(atrasadas.length
      ? faixa("fs-perigo", `${pct(minutosDe(viagens), minutosDe(todas))} dos minutos de atraso`,
        `vêm da reutilização, que é ${pct(viagens.length, todas.length)} das chegadas`)
      : faixa("fs-ok", "Nenhuma reutilização atrasada", plural(viagens.length, "viagem", "viagens")));
    const resumo = criar("div", "fs-resumo");
    resumo.append(
      numero("Minutos de atraso", n(minutosDe(viagens)), "Só da segunda viagem."),
      numero("Chegadas atrasadas", pct(atrasadas.length, viagens.length), `${n(atrasadas.length)} de ${n(viagens.length)}.`),
      numero("Tempo até voltar", duracao(mediana(voltas))),
      numero("Equipe parada", n(turnos.reduce((s, t) => s + t.parada.reutilizacao, 0)) + " min", "Aqui, só quando faltava alguém da reutilização."));
    area.appendChild(resumo);
    if (ranking.length) {
      secao("Motoristas na reutilização", ranking.length, tabela(["Posição", "Motorista", "Driver ID", "Minutos", "Atrasos", "Chegadas", "Média por atraso", "Equipe parada"],
        ranking.map((m, i) => [n(i + 1), m.nome, m.id, n(m.minutos), n(m.atrasos), n(m.chegadas), decimal(m.minutos / m.atrasos), n(m.parada)])), true);
    }
    secao("Viagens", viagens.length, tabela(["Dia", "Motorista", "Rua", "Saiu de manhã", "Voltou", "Tempo até voltar", "Horário da onda", "Minutos"],
      [...viagens].sort((a, b) => b.atraso - a.atraso).map((c) => [curta(c.dia), c.nome, c.rua, hora(c.saiuDeManha), hora(c.chegada),
        c.saiuDeManha === null ? "-" : duracao(c.chegada - c.saiuDeManha), hora(c.horario), n(c.atraso)])));
  }

  // ---- aba Fantasmas: sinais de quem entrou na fila e não estava pronto
  function mostrarFantasmas(area, sinais, abertas, temFila) {
    const secao = FS.fazerSecoes(area, abertas, significado);
    if (!temFila) {
      area.appendChild(faixa("fs-atencao", "Nenhum dia de fila nesse período", "Escolha outro período ou adicione o arquivo da fila."));
      return;
    }
    const fantasmas = sinais.filter((s) => s.fantasma), ausentes = sinais.filter((s) => !s.fantasma);
    const resumo = criar("div", "fs-resumo");
    resumo.append(
      numero("Fantasmas", n(fantasmas.length)),
      numero("Chamado e ausente", n(ausentes.length)),
      numero("Espera após o chamado", duracao(mediana(ausentes.map((s) => s.espera).filter((e) => e !== null)))));
    area.appendChild(resumo);
    if (!sinais.length) return;
    const motoristas = new Map();
    for (const s of sinais) {
      const chave = s.id === "-" ? s.nome : s.id;
      if (!motoristas.has(chave)) motoristas.set(chave, { nome: s.nome, id: s.id, fantasma: 0, ausente: 0, espera: 0 });
      const m = motoristas.get(chave);
      m[s.fantasma ? "fantasma" : "ausente"]++;
      m.espera += s.espera || 0;
    }
    const soma = (m) => m.fantasma + m.ausente;
    secao("Motoristas com sinais", motoristas.size, tabela(["Motorista", "Driver ID", "Sinais", "Fantasma", "Ausente", "Minutos após o chamado"],
      [...motoristas.values()].sort((a, b) => soma(b) - soma(a) || b.fantasma - a.fantasma || b.espera - a.espera)
        .map((m) => [m.nome, m.id, n(soma(m)), n(m.fantasma), n(m.ausente), n(m.espera)])), true);
    secao("Ocorrências", sinais.length, tabela(["Dia", "Motorista", "Situação", "Entrou na fila", "Chamado", "Mesa retirada", "Removido", "Carregou"],
      sinais.map((s) => [curta(s.dia), s.nome, s.fantasma ? "Fantasma" : "Chamado e ausente", hora(s.chegada), hora(s.chamado), hora(s.retirada), hora(s.removido), hora(s.mesa)])));
  }

  // Atalhos e datas entre o primeiro e o último dia. "limites" devolve o período atual
  function fazerPeriodo(primeiro, ultimo, aoMudar) {
    const comTraco = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
    let de = primeiro, ate = ultimo;
    const inicioDoAtalho = { tudo: primeiro, 7: somarAoDia(ultimo, -6), 30: somarAoDia(ultimo, -29) };
    const atalhos = escolhaUnica("Período", [["tudo", "Tudo"], ["7", "7 dias"], ["30", "30 dias"]].filter(
      ([v]) => v === "tudo" || inicioDoAtalho[v] > primeiro), (v) => { de = inicioDoAtalho[v]; ate = ultimo; mudar(); },
    { tudo: "Todos os dias dos arquivos.", 7: "Os 7 últimos dias dos arquivos.", 30: "Os 30 últimos dias dos arquivos." });
    const intervalo = criar("div", "fs-intervalo");
    const [campoDe, campoAte] = ["De", "Até"].map((nome) => {
      const rotulo = criar("label", "", nome), campo = criar("input");
      campo.type = "date";
      campo.min = comTraco(primeiro);
      campo.max = comTraco(ultimo);
      campo.addEventListener("change", () => {
        const valor = campo.value.replace(/-/g, "");
        if (valor && valor >= primeiro && valor <= ultimo) { // fora disso, volta ao que era
          if (nome === "De") { de = valor; if (ate < de) ate = de; } else { ate = valor; if (de > ate) de = ate; }
        }
        mudar();
      });
      rotulo.appendChild(campo);
      intervalo.appendChild(rotulo);
      return campo;
    });
    const controles = criar("div", "fs-controles");
    controles.append(atalhos.grupo, intervalo);
    function marcar() {
      campoDe.value = comTraco(de);
      campoAte.value = comTraco(ate);
      atalhos.marcar(["tudo", "7", "30"].find((v) => inicioDoAtalho[v] === de && ate === ultimo));
    }
    function mudar() { marcar(); aoMudar(); }
    marcar();
    return { controles, limites: () => ({ de, ate }), escolhido: ({ dia }) => dia >= de && dia <= ate };
  }

  // Dias seguidos viram um trecho: "14/12 a 17/12, 20/12"
  function emTrechos(dias) {
    const trechos = [];
    for (const d of dias) {
      const atual = trechos[trechos.length - 1];
      if (atual && somarAoDia(atual[1], 1) === d) atual[1] = d; else trechos.push([d, d]);
    }
    return trechos.map(([a, b]) => (a === b ? curta(a) : `${curta(a)} a ${curta(b)}`)).join(", ");
  }

  // Aviso do que falta no período, só nos arquivos que a aba usa. Some se não falta nada
  function mostrarFalta(caixa, { de, ate }, cobertura, tipos) {
    const dias = [];
    for (let d = de; d <= ate; d = somarAoDia(d, 1)) dias.push(d);
    const completos = dias.filter((d) => tipos.every((t) => cobertura[t].has(d))).length;
    caixa.hidden = completos === dias.length;
    if (caixa.hidden) return;
    const cabeca = comDica(criar("summary", "", `${n(completos)} de ${plural(dias.length, "dia completo", "dias completos")}`),
      "Dia incompleto fica fora da conta. Clique para ver o que falta em cada arquivo.");
    const linhas = tipos.map((t) => [ESPERADOS.find((x) => x.tipo === t).rotulo, dias.filter((d) => !cobertura[t].has(d))]).filter(([, faltam]) => faltam.length);
    caixa.replaceChildren(cabeca, ...linhas.map(([rotulo, faltam]) =>
      vazio(`${rotulo}: ${faltam.length === 1 ? "falta" : "faltam"} ${emTrechos(faltam)}`)));
  }

  function mostrarAbas(area, dados, aoFalhar) {
    const { turnos, sinais, cobertura } = dados;
    // O período vai do primeiro ao último dia achado em qualquer um dos arquivos
    const dias = [...new Set(Object.values(cobertura).flatMap((c) => [...c]))].sort();
    const periodo = fazerPeriodo(dias[0], dias[dias.length - 1], redesenhar);
    const falta = criar("details", "fs-secao");
    falta.id = "fs-at-falta";
    let visao = "primeira";
    const visoes = escolhaUnica("Viagens", [["primeira", "1ª viagem"], ["todos", "Todas"]], (v) => { visao = v; redesenhar(); },
      { primeira: "Sem a reutilização, que tem aba própria.", todos: "1ª viagem e reutilização juntas." });
    periodo.controles.appendChild(visoes.grupo);

    const paineis = {}, abertas = {}, escolha = {};
    for (const nome of ["escalados", "ranking", "reutilizacao", "fantasmas"]) {
      paineis[nome] = criar("div");
      paineis[nome].id = "fs-at-" + nome;
      abertas[nome] = new Map();
    }
    const desenhos = {
      escalados: (p) => mostrarEscalados(p, { ...dados, turnos: turnos.filter(periodo.escolhido), sinais: sinais.filter(periodo.escolhido) }, escolha),
      ranking: (p) => mostrarRanking(p, turnos.filter(periodo.escolhido), abertas.ranking, visao),
      reutilizacao: (p) => mostrarReutilizacao(p, turnos.filter(periodo.escolhido), abertas.reutilizacao),
      fantasmas: (p) => mostrarFantasmas(p, sinais.filter(periodo.escolhido), abertas.fantasmas, [...cobertura.fila].some((dia) => periodo.escolhido({ dia }))),
    };
    let aba = "escalados";
    const abas = escolhaUnica("Visão", [["escalados", "Escalados"], ["ranking", "Ranking"], ["reutilizacao", "Reutilização"], ["fantasmas", "Fantasmas"]],
      (v) => { aba = v; redesenhar(); }, {
        escalados: "Os maiores ofensores que já estão convocados.", ranking: "Quem mais atrasa, pelos minutos acumulados.",
        reutilizacao: "Quem carrega de manhã e volta à tarde.", fantasmas: "Quem entra na fila e não está pronto quando é chamado.",
      });
    abas.grupo.classList.add("fs-abas");
    const barra = criar("div", "fs-barra-topo");
    barra.appendChild(abas.grupo);
    area.replaceChildren(barra, periodo.controles, falta, ...Object.values(paineis));

    function desenhar() {
      abas.marcar(aba);
      visoes.marcar(visao);
      for (const [nome, painel] of Object.entries(paineis)) painel.hidden = nome !== aba;
      visoes.grupo.hidden = aba !== "ranking";
      mostrarFalta(falta, periodo.limites(), cobertura, aba === "fantasmas" ? ["fila"] : ["ats", "convocacao", "fila"]);
      desenhos[aba](paineis[aba]);
    }
    function redesenhar() {
      try { desenhar(); } catch (erro) { aoFalhar(erro, "aba " + aba); }
    }
    desenhar(); // um erro aqui é tratado por quem está carregando
  }

  // ---------------------------------------------------------------- Atrasos

  const ESPERADOS = [
    { tipo: "ats", rotulo: "ATs", arquivo: "br_assignment_task", colunas: ["Task ID", "Corridor-Cage/Route"], varios: true,
      criarLeitor: leitorDeAts, vazio: "não há ATs nos arquivos escolhidos." },
    { tipo: "convocacao", rotulo: "Convocação", arquivo: "br_export_call_up_notification", colunas: ["AT ID", "Call-up Time Slot", "Driver", "Status"], varios: true,
      criarLeitor: leitorDeConvocacoes, vazio: "não há convocação aceita nos arquivos escolhidos." },
    { tipo: "fila", rotulo: "Fila", arquivo: "QueueListLog", colunas: ["Queue ID", "Driver ID/Name", "Action", "Update Time"], varios: true,
      criarLeitor: leitorDaFila, vazio: "não há chegadas nos arquivos escolhidos." },
  ];

  // Descobre pelas colunas qual é o arquivo. O nome não importa
  async function reconhecer(arquivo) {
    if (/\.xlsx?$/i.test(arquivo.name)) return { motivo: "é do Excel. Use CSV ou ZIP." };
    try {
      const { titulos } = await lerTitulos(arquivo);
      const achado = ESPERADOS.find((x) => x.colunas.every((c) => titulos.includes(c.toLowerCase())));
      return achado ? { tipo: achado.tipo } : { motivo: "não tem as colunas das ATs, da convocação nem da fila." };
    } catch (erro) {
      return erro instanceof Falha ? { motivo: erro.message, tecnico: erro.tecnico } : { motivo: "não foi possível ler." };
    }
  }

  function abrirAtrasos(painel, janela) {
    areaDeArquivos(painel, janela, {
      nome: "Atrasos",
      dica: "Solte ou clique para escolher. CSV ou ZIP, um ou mais de cada. Tudo é lido só neste navegador.",
      chamar: (faltam) => (faltam.length === 3 || !faltam.length ? "Solte aqui os três arquivos"
        : "Falta: " + ESPERADOS.filter((x) => faltam.includes(x.tipo)).map((x) => x.rotulo).join(" e ")),
      esperados: ESPERADOS,
      reconhecer,
      async processar(porTipo, { etapa, progresso, velha }) {
        const todos = Object.values(porTipo).flat(), peso = (lista) => lista.reduce((s, f) => s + f.size, 0);
        const lidos = {};
        let antes = 0, arquivosAntes = 0;
        for (const { tipo, rotulo, criarLeitor, vazio } of ESPERADOS) {
          const arquivos = porTipo[tipo];
          etapa("leitura: " + rotulo);
          const { itens } = await lerArquivos(arquivos, { criarLeitor, rotulo, vazio },
            (fracao, i) => progresso((antes + fracao * peso(arquivos)) / (peso(todos) || 1), arquivosAntes + i, todos.length), velha);
          lidos[tipo] = itens;
          antes += peso(arquivos);
          arquivosAntes += arquivos.length;
        }
        etapa("cálculo dos atrasos");
        const dados = analisar(lidos.ats, lidos.convocacao, lidos.fila);
        return { mostrar: (area, falhou) => mostrarAbas(area, dados, falhou) };
      },
    });
  }

  // Códigos do modo códigos: [código, seletor, títulos aceitos]. São fixos: elemento
  // novo ganha o próximo número, no fim da lista, e número antigo não é reaproveitado
  const CODIGOS = [
    ["at-01", "#fs-soltar"],
    ["at-02", "#fs-esperados"],
    ["at-03", ".fs-ficha"],
    ["at-04", "#fs-carga"],
    ["at-05", "#fs-cancelar"],
    ["at-06", ".fs-escolha[aria-label='Período']"],
    ["at-07", ".fs-intervalo"],
    ["at-09", "#fs-at-ranking .fs-numero", "Minutos de atraso"],
    ["at-10", "#fs-at-ranking .fs-numero", "Chegadas atrasadas"],
    ["at-11", "#fs-at-ranking .fs-numero", "Motoristas com atraso"],
    ["at-12", "#fs-at-ranking .fs-numero", "Equipe parada"],
    ["at-13", "#fs-at-ranking .fs-numero", "Não confirmadas"],
    ["at-14", "#fs-at-ranking .fs-secao", "Ranking de atrasos"],
    ["at-15", ".fs-secao", "Início da operação"],
    ["at-16", ".fs-secao", "Não confirmadas"],
    ["at-17", ".fs-busca"],
    ["at-18", "#fs-resultado > .fs-faixa"],
    ["at-19", ".fs-copiar"],
    ["at-20", "#fs-ignorados"],
    ["at-21", ".fs-abas button[data-valor='escalados']"],
    ["at-22", ".fs-abas button[data-valor='ranking']"],
    ["at-23", ".fs-abas button[data-valor='reutilizacao']"],
    ["at-24", ".fs-abas button[data-valor='fantasmas']"],
    ["at-25", ".fs-dia"],
    ["at-26", "#fs-at-escalados .fs-faixa"],
    ["at-27", ".fs-cartao"],
    ["at-28", ".fs-cartao .fs-taxa"],
    ["at-29", ".fs-cartao .fs-barra"],
    ["at-30", ".fs-viagem"],
    ["at-31", ".fs-selos"],
    ["at-32", ".fs-cartao-rodape"],
    ["at-33", ".fs-escolha[aria-label='Viagens']"],
    ["at-34", "#fs-at-reutilizacao .fs-faixa"],
    ["at-35", "#fs-at-reutilizacao .fs-numero", "Minutos de atraso"],
    ["at-36", "#fs-at-reutilizacao .fs-numero", "Chegadas atrasadas"],
    ["at-37", "#fs-at-reutilizacao .fs-numero", "Tempo até voltar"],
    ["at-38", "#fs-at-reutilizacao .fs-numero", "Equipe parada"],
    ["at-39", "#fs-at-reutilizacao .fs-secao", "Motoristas na reutilização"],
    ["at-40", "#fs-at-reutilizacao .fs-secao", "Viagens"],
    ["at-41", "#fs-at-fantasmas .fs-numero", "Fantasmas"],
    ["at-42", "#fs-at-fantasmas .fs-numero", "Chamado e ausente"],
    ["at-43", "#fs-at-fantasmas .fs-numero", "Espera após o chamado"],
    ["at-44", "#fs-at-fantasmas .fs-secao", "Motoristas com sinais"],
    ["at-45", "#fs-at-fantasmas .fs-secao", "Ocorrências"],
    ["at-46", "#fs-at-falta"],
  ];

  FS.miniApps.push({
    nome: "Atrasos",
    descricao: "Motoristas que mais atrasam o carregamento",
    cores: ["#5b8cff", "#3730c9"],
    icone: `<svg viewBox="0 0 24 24" aria-hidden="true" style="--fs-tinta: #3730c9"><circle class="fs-cheio" cx="13.5" cy="13" r="8.5"/><path style="stroke: var(--fs-tinta)" d="M13.5 8.5V13l3 2"/><path d="M11 2h5M1.5 9.5h3M.8 13h2.7M1.5 16.5h3"/></svg>`,
    abrir: abrirAtrasos,
    tutorial: [
      ["Baixe os três arquivos", "No SPX, exporte as ATs, a convocação dos motoristas e o registro da fila, todos do mesmo período. A lista na tela mostra o nome de cada arquivo."],
      ["Solte os arquivos", "Arraste tudo junto para a janela, em CSV ou ZIP. O período escolhido na tela vale para todas as abas, e um aviso mostra o que falta em cada arquivo."],
      ["Veja quem está escalado", "Os cartões mostram os 10 maiores ofensores da 1ª viagem no período que foram convocados, com o horário em que precisam chegar."],
      ["Compare no ranking", "Os motoristas aparecem pelos minutos acumulados. Em Início da operação, veja a que horas cada turno começou."],
      ["Separe a reutilização e os fantasmas", "Cada um tem sua aba: quem volta para a segunda viagem e quem entra na fila mas não está pronto quando é chamado."],
    ],
    significados: SIGNIFICADOS,
    codigos: CODIGOS,
  });
})();
