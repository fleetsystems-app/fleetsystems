// FleetSystems: janela, menu, tema e ajuda. Abre como página ou como favorito sobre o portal.
(function () {
  // Para criar outro mini app, acrescente o arquivo dele aqui. O cartão na tela
  // inicial, o título, o botão Voltar e a ajuda aparecem sozinhos.
  const ARQUIVOS = [
    "comum.js",
    "miniapps/block-monitor/block-monitor.js",
    "miniapps/atrasos/atrasos.js",
  ];

  if (document.getElementById("fs-overlay-backdrop") || window.fsCarregando) return;
  window.fsCarregando = true; // um segundo clique não abre duas janelas

  const atual = document.currentScript;
  const baseUrl = atual ? atual.src.substring(0, atual.src.lastIndexOf("/") + 1) : "";
  const FS = window.FleetSystems = { versao: "V0.2", miniApps: [], codigoDe: () => "" };

  const carregarArquivo = (nome) => new Promise((ok, falhou) => {
    const s = document.createElement("script");
    s.src = baseUrl + nome + "?v=" + Date.now();
    s.onload = () => { s.remove(); ok(); };
    s.onerror = () => { s.remove(); falhou(new Error(nome)); };
    document.head.appendChild(s);
  });

  (async () => {
    try {
      for (const nome of ARQUIVOS) await carregarArquivo(nome); // em ordem: comum.js primeiro
    } catch (erro) {
      alert("O FleetSystems não carregou (" + erro.message + "). Confira a internet e tente de novo.");
      return;
    } finally {
      window.fsCarregando = false;
    }
    abrirJanela();
  })();

  function abrirJanela() {
    const { criar, mostrarDica, esconderDica, comDica } = FS;

    const estiloAntigo = document.getElementById("fs-overlay-style");
    if (estiloAntigo) estiloAntigo.remove(); // outra versão pode ter sido aberta antes
    const link = criar("link");
    link.id = "fs-overlay-style";
    link.rel = "stylesheet";
    link.href = baseUrl + "style.css?v=" + Date.now();
    document.head.appendChild(link);

    const fundo = criar("div");
    fundo.id = "fs-overlay-backdrop";
    fundo.innerHTML = `
      <div id="fs-overlay-modal" role="dialog" aria-label="FleetSystems">
        <div id="fs-header">
          <div id="fs-topo-esquerda">
            <button id="fs-recolher" type="button" aria-controls="fs-menu"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg></button>
            <span id="fs-logo">Fleet<span>Systems</span></span>
          </div>
          <div id="fs-topo-direita">
            <span id="fs-marca-topo">Shopee | Fleet
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6h12v11H2zM14 10h4.5l3.5 3.8V17h-8z"/><circle cx="7" cy="17.5" r="2.2"/><circle cx="17.5" cy="17.5" r="2.2"/></svg>
            </span>
            <button id="fs-ajuda-btn" type="button" aria-label="Ajuda" data-dica="Tutorial e significado dos números.">?</button>
            <button id="fs-tema" type="button">
              <svg class="fs-sol" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>
              <svg class="fs-lua" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2z"/></svg>
            </button>
            <button id="fs-close-btn" type="button" data-dica="Fecha e apaga os dados da tela." aria-label="Fechar">&times;</button>
          </div>
        </div>
        <div id="fs-corpo">
          <div id="fs-menu">
            <button id="fs-todas" type="button"><span>Apps</span><span>${FS.miniApps.length}</span></button>
            <div id="fs-credito"><strong>FleetSystems ${FS.versao}</strong><span>Gilberto.Oliveira</span><span>LRN-04</span><span id="fs-modo" hidden>Códigos ligados</span></div>
          </div>
          <div id="fs-content">
            <div id="fs-inicio">
              <h2>Todas as ferramentas</h2>
              <div id="fs-cartoes"></div>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(fundo);
    // Sem isto, um arquivo solto fora do lugar abriria no navegador e tiraria você do portal
    for (const evento of ["dragover", "drop"]) fundo.addEventListener(evento, (e) => e.preventDefault());

    const pegar = (id) => fundo.querySelector("#" + id);
    const conteudo = pegar("fs-content");
    const inicio = pegar("fs-inicio");

    function mostrarTela(tela) {
      for (const t of conteudo.children) t.hidden = t !== tela;
      pegar("fs-todas").classList.toggle("fs-ativo", tela === inicio);
      conteudo.scrollTop = 0;
    }

    for (const app of FS.miniApps) {
      const cartao = criar("button", "fs-app");
      cartao.type = "button";
      const icone = criar("span", "fs-icone");
      icone.innerHTML = app.icone;
      icone.style.background = `linear-gradient(145deg, ${app.cores.join(", ")})`;
      const textos = criar("span", "fs-app-textos");
      textos.append(criar("strong", "", app.nome), criar("span", "", app.descricao));
      cartao.append(icone, textos);

      // A tela é criada no primeiro clique. Voltar só a esconde, sem perder o resultado
      let tela = null;
      cartao.addEventListener("click", () => {
        if (!tela) {
          tela = criar("div", "fs-tela");
          tela.codigos = app.codigos || [];
          const topo = criar("div", "fs-tela-topo");
          const voltar = criar("button", "fs-voltar", "← Voltar");
          voltar.type = "button";
          comDica(voltar, "Volta às ferramentas sem perder o resultado.");
          voltar.addEventListener("click", () => { mostrarTela(inicio); cartao.focus(); });
          topo.append(voltar, criar("h1", "", app.nome));
          const painel = criar("div");
          tela.append(topo, painel);
          conteudo.appendChild(tela);
          app.abrir(painel, { fundo, conteudo });
        }
        mostrarTela(tela);
        tela.querySelector(".fs-voltar").focus();
      });
      pegar("fs-cartoes").appendChild(cartao);
    }

    // Tema: segue o do computador até o usuário escolher. O navegador guarda só essa escolha
    const janela = pegar("fs-overlay-modal");
    function aplicarTema(tema) {
      janela.dataset.tema = tema;
      const texto = tema === "claro" ? "Mudar para o modo escuro" : "Mudar para o modo claro";
      comDica(pegar("fs-tema"), texto + ".");
      pegar("fs-tema").setAttribute("aria-label", texto);
    }
    let temaGuardado = null;
    try { temaGuardado = localStorage.getItem("fs-tema"); } catch (erro) { /* bloqueado: segue o computador */ }
    aplicarTema(["claro", "escuro"].includes(temaGuardado) ? temaGuardado
      : matchMedia("(prefers-color-scheme: light)").matches ? "claro" : "escuro");
    pegar("fs-tema").addEventListener("click", () => {
      const novo = janela.dataset.tema === "claro" ? "escuro" : "claro";
      aplicarTema(novo);
      try { localStorage.setItem("fs-tema", novo); } catch (erro) { /* vale só até fechar */ }
    });

    // Menu lateral recolhido ou aberto. O navegador guarda a escolha
    function recolherMenu(recolhido) {
      const texto = recolhido ? "Abrir o menu lateral" : "Recolher o menu lateral";
      pegar("fs-menu").hidden = recolhido;
      pegar("fs-recolher").setAttribute("aria-expanded", !recolhido);
      pegar("fs-recolher").setAttribute("aria-label", texto);
      comDica(pegar("fs-recolher"), texto + ".");
    }
    let menuGuardado = null;
    try { menuGuardado = localStorage.getItem("fs-menu"); } catch (erro) { /* bloqueado: começa aberto */ }
    recolherMenu(menuGuardado === "recolhido");
    pegar("fs-recolher").addEventListener("click", () => {
      const recolher = !pegar("fs-menu").hidden;
      recolherMenu(recolher);
      try { localStorage.setItem("fs-menu", recolher ? "recolhido" : "aberto"); } catch (erro) { /* vale só até fechar */ }
    });

    // Ajuda: tutorial e significado dos números de cada mini app
    function abrirAjuda() {
      if (pegar("fs-ajuda") || pegar("fs-aviso")) return;
      const ajuda = criar("div");
      ajuda.id = "fs-ajuda";
      ajuda.setAttribute("role", "dialog");
      ajuda.setAttribute("aria-label", "Ajuda");
      const caixa = criar("div");
      const fechar = criar("button", "fs-voltar", "← Fechar ajuda");
      fechar.type = "button";
      caixa.appendChild(fechar);
      for (const app of FS.miniApps) {
        caixa.appendChild(criar("h2", "", "Como usar o " + app.nome));
        const passos = criar("ol");
        for (const [titulo, texto] of app.tutorial || []) {
          const passo = criar("li");
          passo.append(criar("strong", "", titulo), criar("span", "", texto));
          passos.appendChild(passo);
        }
        caixa.append(passos, criar("h2", "", "O que significa cada número"));
        const lista = criar("dl");
        for (const [nome, texto] of Object.entries(app.significados || {})) lista.append(criar("dt", "", nome), criar("dd", "", texto));
        caixa.appendChild(lista);
      }
      caixa.append(criar("h2", "", "Dicas"),
        criar("p", "", "Pare o mouse por 1 segundo sobre um botão ou número para ver o que ele faz. Se aparecer um erro, use Copiar diagnóstico e mande o texto para quem cuida da ferramenta."),
        criar("h2", "", "Instalar em outro computador"));
      const instalar = criar("a", "", "Abrir o passo a passo de instalação");
      instalar.href = baseUrl + "instalar.html";
      instalar.target = "_blank";
      instalar.rel = "noopener noreferrer";
      caixa.appendChild(instalar);
      ajuda.appendChild(caixa);
      const corpo = pegar("fs-corpo");
      const sair = () => {
        ajuda.remove();
        corpo.inert = false;
        pegar("fs-ajuda-btn").focus();
      };
      fechar.addEventListener("click", sair);
      ajuda.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { e.stopPropagation(); sair(); }
      });
      corpo.inert = true;
      janela.appendChild(ajuda);
      fechar.focus();
    }
    pegar("fs-ajuda-btn").addEventListener("click", () => {
      const aberta = pegar("fs-ajuda");
      if (aberta) aberta.querySelector("button").click();
      else abrirAjuda();
    });

    // Modo códigos: 5 cliques no crédito do menu ligam ou desligam. Mostra na dica o
    // código do elemento, para pedir mudanças. Só esconde: não protege nada.
    // Código é fixo: elemento novo ganha o próximo número e número antigo não volta
    const CODIGOS = [
      ["fs-01", "#fs-logo"], ["fs-02", "#fs-marca-topo"], ["fs-03", "#fs-ajuda-btn"], ["fs-04", "#fs-tema"],
      ["fs-05", "#fs-close-btn"], ["fs-06", "#fs-todas"], ["fs-07", "#fs-credito"], ["fs-08", ".fs-app"],
      ["fs-09", ".fs-tela-topo .fs-voltar"], ["fs-10", ".fs-tela-topo h1"], ["fs-11", "#fs-inicio h2"],
      ["fs-12", "#fs-menu"], ["fs-13", "#fs-ajuda"], ["fs-14", "#fs-ajuda .fs-voltar"], ["fs-15", "#fs-aviso"],
      ["fs-16", "#fs-recolher"],
    ];
    const MARCA_CODIGOS = "fs-codigos";
    let modoCodigos = false;
    try { modoCodigos = localStorage.getItem(MARCA_CODIGOS) === "1"; } catch (erro) { /* bloqueado: desligado */ }
    pegar("fs-modo").hidden = !modoCodigos;
    pegar("fs-credito").addEventListener("click", (e) => {
      if (e.detail !== 5) return; // cliques seguidos
      modoCodigos = !modoCodigos;
      pegar("fs-modo").hidden = !modoCodigos;
      try {
        if (modoCodigos) localStorage.setItem(MARCA_CODIGOS, "1");
        else localStorage.removeItem(MARCA_CODIGOS);
      } catch (erro) { /* vale só até fechar */ }
    });

    // Elemento com código mais próximo do mouse. Item da lista: [código, seletor, títulos aceitos]
    function acharCodigo(elemento) {
      if (!modoCodigos) return null;
      const tela = elemento.closest(".fs-tela");
      const lista = [...CODIGOS, ...(tela ? tela.codigos : [])];
      for (let el = elemento; el && el !== janela; el = el.parentElement) {
        const achado = lista.find(([, seletor, ...titulos]) => el.matches(seletor) && (!titulos.length ||
          titulos.includes(el.dataset.titulo || (el.querySelector("figcaption, :scope > span") || {}).textContent)));
        if (achado) return { el, codigo: achado[0] };
      }
      return null;
    }
    FS.codigoDe = (elemento) => (acharCodigo(elemento) || { codigo: "" }).codigo;

    // Dicas: aparecem quando o mouse para 1 segundo sobre algo com data-dica
    // ou, no modo códigos, sobre algo com código
    let esperaDica = 0, alvoDica = null;
    function largarDica() {
      clearTimeout(esperaDica);
      if (alvoDica) esconderDica();
      alvoDica = null;
    }
    fundo.addEventListener("mouseover", (e) => {
      const comTexto = e.target.closest("[data-dica]");
      const comCodigo = (acharCodigo(e.target) || {}).el;
      const alvo = comCodigo && (!comTexto || comTexto.contains(comCodigo)) ? comCodigo : comTexto;
      if (alvo === alvoDica) return;
      largarDica();
      if (!alvo) return;
      alvoDica = alvo;
      esperaDica = setTimeout(() => {
        const dica = pegar("fs-dica-grafico");
        if (!alvo.isConnected || (dica && !dica.hidden)) return; // o gráfico já mostra a dele
        mostrarDica(alvo, comTexto ? [comTexto.dataset.dica] : []);
      }, 1000);
    });
    fundo.addEventListener("mouseleave", largarDica);
    for (const evento of ["mousedown", "keydown", "scroll", "dragover"]) fundo.addEventListener(evento, largarDica, true);

    // Aviso do primeiro acesso. O navegador guarda só a marca de "já vi"
    const MARCA_AVISO = "fs-aviso-visto";
    let avisoVisto = false;
    try { avisoVisto = localStorage.getItem(MARCA_AVISO) === "1"; } catch (erro) { /* bloqueado: mostra sempre */ }
    if (!avisoVisto) {
      const aviso = criar("div");
      aviso.id = "fs-aviso";
      aviso.innerHTML = `
        <div role="dialog" aria-labelledby="fs-aviso-titulo">
          <h2 id="fs-aviso-titulo">Seus dados ficam com você</h2>
          <p>Os arquivos são lidos só neste navegador. Nada é enviado nem salvo. Ao fechar, tudo some.</p>
          <button type="button">Entendi</button>
          <button type="button" class="fs-secundario">Ver tutorial</button>
        </div>
      `;
      const corpo = pegar("fs-corpo");
      corpo.inert = true;
      janela.appendChild(aviso);
      const [entendi, verTutorial] = aviso.querySelectorAll("button");
      const fecharAviso = () => {
        try { localStorage.setItem(MARCA_AVISO, "1"); } catch (erro) { /* sem a marca, o aviso volta na próxima vez */ }
        aviso.remove();
        corpo.inert = false;
        conteudo.querySelector(".fs-app").focus();
      };
      entendi.addEventListener("click", fecharAviso);
      verTutorial.addEventListener("click", () => { fecharAviso(); abrirAjuda(); });
      entendi.focus();
    }

    pegar("fs-todas").addEventListener("click", () => mostrarTela(inicio));
    // Fecha só pelo "X", para um clique fora não apagar o resultado
    pegar("fs-close-btn").addEventListener("click", () => fundo.remove());
    mostrarTela(inicio);
  }
})();
