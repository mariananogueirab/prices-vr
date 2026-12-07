"use strict";
const $ = (s, el = document) => el.querySelector(s);
const brl = v => v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/(\d)\s+(kg|g|gr|l|lt|ml)\b/g, "$1$2");
// "2026-11-29" (só data) não pode virar UTC, senão vira o dia anterior no fuso do Brasil
const dataBR = iso => !iso ? "" : /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.slice(8, 10) + "/" + iso.slice(5, 7)
  : new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const recuperar = (k, p) => { try { return JSON.parse(localStorage.getItem(k)) ?? p; } catch { return p; } };
const icone = (id, cls = "") => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

const SECOES_UI = {
  "Açougue": ["🥩", "#fde8e4"], "Peixaria": ["🐟", "#e3effd"], "Hortifruti": ["🥬", "#e5f5e3"],
  "Mercearia": ["🍚", "#fbf1dc"], "Laticínios": ["🧀", "#fdf6d8"], "Bebidas": ["🥤", "#e8eafd"],
  "Limpeza": ["🧴", "#e1f4f6"], "Higiene": ["🪥", "#f1e6fa"], "Baby": ["🍼", "#e6f1fb"],
  "Pet": ["🐾", "#f3ece4"],
  "Farmácia": ["💊", "#fde6ee"],
};
const ORDEM_SECOES = Object.keys(SECOES_UI);
const TIPO_LOJA = { atacadao: "Atacarejo", spani: "Atacarejo", bramil: "Supermercado", royal: "Supermercado",
  hortifruti: "Hortifruti Natural da Terra · frutas, carnes e peixes",
  pacheco: "Farmácia · preço do site, igual em todas as lojas de VR", venancio: "Farmácia · preço do site, igual em todas as lojas de VR" };
const hora = iso => iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
const mapa = l => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${l.nome} ${l.endereco}, Volta Redonda RJ`)}`;
let SECOES_NOMES = [];   // ordem do JSON: p.sec é o índice nela

// Duas abas usam a mesma tela de busca: cada uma só enxerga as lojas do seu tipo
const MODOS = {
  mercados: { tipo: "mercado", busca: "Arroz 5kg, picanha, tilápia…", lojas: "Lojas pesquisadas",
              secoes: ORDEM_SECOES.filter(s => s !== "Farmácia" && s !== "Baby") },
  // farmácia só busca remédio e higiene (os poucos itens de outras seções aparecem na busca)
  farmacias: { tipo: "farmacia", busca: "Dipirona, shampoo, protetor solar…", lojas: "Farmácias pesquisadas",
               secoes: ["Farmácia", "Higiene"] },
  // Baby junta mercados e farmácias, para comparar a mesma fralda nos dois
  baby: { tipo: null, so: "Baby", busca: "Fralda, lenço umedecido, papinha…", lojas: "Lojas com itens de bebê",
          secoes: [] },
};
const params = new URLSearchParams(location.search);
const st = {
  modo: ["farmacias", "baby"].includes(params.get("ver")) ? params.get("ver") : "mercados",
  lojas: [], todos: [], produtos: [], secoes: {}, ranking: [], doModo: new Set(),
  loja: new URLSearchParams(location.search).get("loja"),
  sec: new URLSearchParams(location.search).get("secao"),
  lista: recuperar("lista-vr", []),
  achados: [], mostrando: 0,
  comb: null, combProduto: "GASOLINA COMUM",
};

// ---------------------------------------------------------------- navegação
document.querySelectorAll(".aba").forEach(b => b.addEventListener("click", () => {
  abrir(b.dataset.tela);
  // conta quais abas o pessoal usa (evento anônimo no GoatCounter)
  try { window.goatcounter?.count?.({ path: `aba-${b.dataset.tela}`, title: b.textContent.trim(), event: true }); } catch {}
}));
function abrir(tela) {
  const busca = tela in MODOS;
  document.querySelectorAll(".aba").forEach(b => b.classList.toggle("ativa", b.dataset.tela === tela));
  document.querySelectorAll(".tela").forEach(s => s.hidden = s.id !== `tela-${busca ? "buscar" : tela}`);
  $(".busca").hidden = !busca;
  if (busca && tela !== st.modo) {   // trocou Mercados <-> Farmácias: começa do zero
    st.modo = tela;
    st.loja = st.sec = null;
    $("#q").value = "";
    if (st.todos.length) { aplicarModo(); renderInicio(); buscar(); }
  }
  medirTopo();
  if (tela === "lista") renderLista();
  if (tela === "combustivel") carregarComb();
  scrollTo(0, 0);
}
function medirTopo() {
  document.documentElement.style.setProperty("--topo-h", $(".topo").offsetHeight + "px");
}
addEventListener("resize", medirTopo);

let avisoTimer;
function avisar(txt) {
  const a = $("#aviso");
  a.textContent = txt;
  a.classList.add("on");
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => a.classList.remove("on"), 1800);
}

// ---------------------------------------------------------------- dados
async function carregar() {
  medirTopo();
  $("#destaques").innerHTML = `<li class="esqueleto"></li>`.repeat(3);
  try {
    const d = await (await fetch("data/mercados.json", { cache: "no-cache" })).json();
    st.lojas = d.lojas;
    st.secoes = d.secoes;
    SECOES_NOMES = Object.keys(d.secoes);
    st.todos = d.produtos.map(p => ({
      nome: p[0], rot: p[1], ub: p[2], qb: p[3], sec: p[4], img: p[5], ofs: p[6],
      txt: norm(p[0]), id: p[0] + "|" + p[1],
    }));
    st.porId = new Map(st.todos.map(p => [p.id, p]));
    $("#atualizado").textContent = `Volta Redonda · atualizado ${dataBR(d.atualizado)}`;
    const lj = st.lojas.find(l => l.id === st.loja);
    if (!lj) st.loja = null;
    else if (st.modo !== "baby") st.modo = lj.tipo === "farmacia" ? "farmacias" : "mercados";   // link com ?loja= abre na aba certa
    if (!SECOES_NOMES.includes(st.sec)) st.sec = null;
    aplicarModo();
    abrir(st.modo);
    renderInicio();
    atualizarBadge();
    $("#q").value = new URLSearchParams(location.search).get("q") || "";
    buscar();
  } catch (e) {
    $("#destaques").innerHTML = `<li class="nada">Não consegui carregar os preços. Tente recarregar a página.</li>`;
  }
}

// produtos do modo atual, só com as ofertas das lojas do modo; ranking calculado sobre eles
function aplicarModo() {
  const m = MODOS[st.modo];
  st.doModo = new Set(st.lojas.map((l, i) => !m.tipo || (l.tipo || "mercado") === m.tipo ? i : -1).filter(i => i >= 0));
  const so = m.so ? SECOES_NOMES.indexOf(m.so) : -1;
  st.produtos = [];
  for (const p of st.todos) {
    if (so >= 0 && p.sec !== so) continue;
    const ofs = p.ofs.filter(o => st.doModo.has(o[0]));
    if (ofs.length) st.produtos.push(ofs.length === p.ofs.length ? p : { ...p, ofs });
  }
  if (m.so) st.doModo = new Set(st.produtos.flatMap(p => p.ofs.map(o => o[0])));   // só lojas que têm o item
  // índice: preço médio de cada loja em relação à média, nos produtos vendidos em 2+ lojas
  const ind = {};
  for (const p of st.produtos) {
    if (p.ofs.length < 2) continue;
    const media = p.ofs.reduce((s, o) => s + o[1], 0) / p.ofs.length;
    for (const o of p.ofs) (ind[o[0]] ||= []).push(o[1] / media);
  }
  st.ranking = Object.entries(ind).map(([i, v]) => ({ loja: +i, indice: 100 * v.reduce((a, b) => a + b, 0) / v.length }))
    .sort((a, b) => a.indice - b.indice);
  $("#q").placeholder = m.busca;
  $("#aviso-remedio").hidden = st.modo !== "farmacias";
  $("#titulo-lojas").firstChild.textContent = m.lojas + " ";
}

const loja = i => st.lojas[i];
const urlOferta = o => loja(o[0]).url + o[3];
const imgProduto = p => p.img ? loja(p.img[0]).img + p.img[1] : null;
const porKg = (p, preco) => (p.qb > 0 && (p.ub === "g" || p.ub === "ml")) ? preco / p.qb * 1000 : null;
const unKg = p => p.ub === "ml" ? "L" : "kg";
const idxLoja = id => st.lojas.findIndex(l => l.id === id);
const secaoDe = p => SECOES_NOMES[p.sec];
const avatar = (l, peq) => `<span class="avatar ${peq ? "p" : ""}" style="background:${l.cor}">${esc(l.nome[0])}</span>`;
const thumb = (p, cls = "thumb") => {
  const img = imgProduto(p);
  return img ? `<img class="${cls}" loading="lazy" src="${esc(img)}" alt="">`
    : `<span class="${cls} vazio">${SECOES_UI[secaoDe(p)]?.[0] || "🛒"}</span>`;
};

// ---------------------------------------------------------------- início
function renderInicio() {
  // categorias
  const contagem = {};
  for (const p of st.produtos) contagem[secaoDe(p)] = (contagem[secaoDe(p)] || 0) + 1;
  const so = MODOS[st.modo].so;
  $("#titulo-cat").textContent = so ? "O que você procura?" : "Categorias";
  $("#categorias").classList.toggle("atalhos", !!so);
  $("#categorias").innerHTML = so
    ? (st.secoes[so] || []).map(t => `<button class="chip" data-q="${esc(t)}">${esc(t)}</button>`).join("")
    : MODOS[st.modo].secoes.filter(s => contagem[s]).map(s => `
    <button class="cat" data-sec="${s}"><span class="emo" style="background:${SECOES_UI[s][1]}">${SECOES_UI[s][0]}</span>
      ${s}<small>${contagem[s].toLocaleString("pt-BR")}</small></button>`).join("");

  // lojas na ordem do ranking (mais barata primeiro), com endereço
  const ordem = [...st.ranking.map(r => r.loja), ...[...st.doModo].filter(i => !st.ranking.some(r => r.loja === i))];
  $("#lojas").innerHTML = ordem.map((i, k) => {
    const l = loja(i), r = st.ranking.find(r => r.loja === i);
    return `<div class="loja-linha">
      <button class="ver" data-loja="${l.id}" aria-label="Ver produtos do ${esc(l.nome)}">${avatar(l)}</button>
      <div class="loja-txt">
        <button class="ver" data-loja="${l.id}"><span class="nome-loja">${esc(l.nome)}
          ${k === 0 && r ? `<span class="medalha">mais barata</span>` : ""}</span></button>
        <div class="tipo">${esc(TIPO_LOJA[l.id] || "Supermercado")} · ${l.n.toLocaleString("pt-BR")} produtos</div>
        ${l.endereco ? `<a class="end" href="${mapa(l)}" target="_blank" rel="noopener">${icone("mapa")}${esc(l.endereco)}</a>` : ""}
      </div>
      <button class="ver" data-loja="${l.id}"><span class="loja-idx">${r ? `<b>${r.indice.toFixed(0)}</b><small>índice</small>` : ""}</span></button>
    </div>`;
  }).join("") + `<p class="nota-idx">Índice = preço médio da loja nos produtos vendidos em 2+ lojas (100 = média). Toque numa loja para ver tudo dela.</p>`;

  // maiores diferenças: mesmo produto em 2+ lojas, diferença real (até 60%, acima disso costuma ser produto diferente)
  const dest = [];
  for (const p of st.produtos) {
    if (p.ofs.length < 2) continue;
    const menor = p.ofs[0][1], maior = p.ofs[p.ofs.length - 1][1], pct = (maior - menor) / maior;
    if (menor >= 4 && pct >= .15 && pct <= .6) dest.push({ p, ofs: p.ofs, principal: p.ofs[0], dif: maior - menor, pct });
  }
  dest.sort((a, b) => b.dif - a.dif);
  st.destaques = dest.slice(0, 8);
  $("#destaques").innerHTML = st.destaques.map((a, k) => itemHTML(a, "d" + k)).join("");

  $("#fontes").innerHTML = "Preços copiados dos sites: " + [...st.doModo].map(loja).map(l =>
    `<a href="${esc(l.site)}" target="_blank" rel="noopener">${esc(l.nome)}</a>`).join(" · ") +
    ".<br>Confira na loja antes de comprar: o preço pode ter mudado.";
}
$("#categorias").addEventListener("click", e => {
  const q = e.target.closest("[data-q]");
  if (q) { $("#q").value = q.dataset.q; buscar(); scrollTo(0, 0); return; }
  const b = e.target.closest(".cat");
  if (b) { st.sec = b.dataset.sec; buscar(); scrollTo(0, 0); }
});
$("#lojas").addEventListener("click", e => {
  const b = e.target.closest(".ver");
  if (b) { st.loja = b.dataset.loja; buscar(); scrollTo(0, 0); }
});

// ---------------------------------------------------------------- filtros
function renderFiltros() {
  const sec = st.sec ? `<button class="chip filtro-sec" data-tira="sec" aria-label="Tirar filtro ${esc(st.sec)}">${SECOES_UI[st.sec]?.[0] || ""} ${esc(st.sec)} ${icone("x")}</button>` : "";
  // loja escolhida vem logo depois de "Todas", para ficar visível sem rolar a fileira
  const ordem = [...st.doModo].map(loja).sort((a, b) => (b.id === st.loja) - (a.id === st.loja));
  $("#chips-filtro").innerHTML = sec +
    `<button class="chip ${st.loja ? "" : "sel"}" data-loja="">Todas</button>` +
    ordem.map(l => `<button class="chip ${st.loja === l.id ? "sel" : ""}" data-loja="${l.id}">${avatar(l, true)}${esc(l.nome)}</button>`).join("");
  $("#chips-filtro").scrollLeft = 0;
  const sug = st.sec || MODOS[st.modo].so;
  $("#sugestoes").innerHTML = sug && !$("#q").value.trim()
    ? st.secoes[sug].map(t => `<button class="chip">${esc(t)}</button>`).join("") : "";
}
$("#chips-filtro").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (!b) return;
  if (b.dataset.tira === "sec") st.sec = null;
  else st.loja = b.dataset.loja === st.loja ? null : (b.dataset.loja || null);
  buscar();
});
$("#sugestoes").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (b) { $("#q").value = b.textContent; buscar(); }
});

// ---------------------------------------------------------------- busca
let timer;
$("#q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(buscar, 180); });
$("#q").addEventListener("focus", () => { if ($("#tela-buscar").hidden) abrir(st.modo); });
$("#form-busca").addEventListener("submit", e => { e.preventDefault(); buscar(); $("#q").blur(); });
$("#limpar-q").addEventListener("click", () => {
  $("#q").value = "";
  if (!$("#q").value) { st.sec = null; st.loja = null; }
  buscar();
});
$("#ordem").addEventListener("change", buscar);
$("#mais").addEventListener("click", () => renderResultados(true));

function buscar() {
  const termo = $("#q").value.trim();
  const temBusca = termo.length >= 2 || !!st.loja || !!st.sec;
  $("#limpar-q").hidden = !temBusca;
  $("#inicio").hidden = temBusca;
  $("#filtros").hidden = !temBusca;
  const url = new URLSearchParams();
  if (st.modo !== "mercados") url.set("ver", st.modo);
  if (termo) url.set("q", termo);
  if (st.sec) url.set("secao", st.sec);
  if (st.loja) url.set("loja", st.loja);
  history.replaceState(null, "", url.size ? `?${url}` : location.pathname);
  // cartão da loja escolhida (endereço, mapa e site)
  const lj = st.loja ? st.lojas.find(l => l.id === st.loja) : null;
  $("#loja-info").innerHTML = lj ? `<div class="loja-topo">${avatar(lj)}
      <div class="loja-txt"><div class="nome-loja">${esc(lj.nome)}</div>
        ${lj.endereco ? `<a class="end" href="${mapa(lj)}" target="_blank" rel="noopener">${icone("mapa")}${esc(lj.endereco)}</a>` : ""}</div>
      <a class="ir" href="${esc(lj.site)}" target="_blank" rel="noopener" aria-label="Site do ${esc(lj.nome)}">${icone("link")}</a>
    </div>` : "";
  if (!temBusca) { st.achados = []; $("#resultados").innerHTML = ""; $("#mais").hidden = true; return; }
  renderFiltros();

  const toks = termo.length >= 2 ? norm(termo).split(/\s+/).filter(Boolean) : [];
  const li = st.loja ? idxLoja(st.loja) : -1;
  const secIdx = st.sec ? SECOES_NOMES.indexOf(st.sec) : -1;
  const achados = [];
  for (const p of st.produtos) {
    if (secIdx >= 0 && p.sec !== secIdx) continue;
    if (!toks.every(t => p.txt.includes(t))) continue;
    // com loja escolhida: só produtos dela, mostrando o preço dela
    const principal = li >= 0 ? p.ofs.find(o => o[0] === li) : p.ofs[0];
    if (!principal) continue;
    // relevância: nome começa com o termo > termo como palavra inteira > termo no meio
    let rel = 2;
    if (toks.length) {
      const pos = p.txt.indexOf(toks[0]);
      rel = pos === 0 ? 0 : /[^a-z0-9]/.test(p.txt[pos - 1] || " ") ? 1 : 2;
    }
    achados.push({ p, ofs: p.ofs, principal, menor: principal[1], kg: porKg(p, principal[1]),
                   dif: p.ofs[p.ofs.length - 1][1] - p.ofs[0][1], rel });
  }
  const ord = {
    relevancia: toks.length
      ? (a, b) => a.rel - b.rel || (b.ofs.length > 1) - (a.ofs.length > 1) || a.menor - b.menor
      : (a, b) => a.p.sec - b.p.sec || a.p.txt.localeCompare(b.p.txt),
    preco: (a, b) => a.menor - b.menor,
    kg: (a, b) => (a.kg == null) - (b.kg == null) || (a.kg ?? 0) - (b.kg ?? 0),
    economia: (a, b) => b.dif - a.dif,
  }[$("#ordem").value];
  achados.sort(ord);
  st.achados = achados;

  const n = achados.length.toLocaleString("pt-BR");
  let resumo = `${n} produto${achados.length === 1 ? "" : "s"}`;
  if (li >= 0) {
    const caro = achados.filter(a => a.ofs[0][1] < a.principal[1] - 0.005).length;
    if (caro) resumo += ` · ${caro} mais barato${caro === 1 ? "" : "s"} fora`;
  } else {
    const comp = achados.filter(a => a.ofs.length > 1).length;
    if (comp) resumo += ` · ${comp} em 2+ lojas`;
  }
  $("#resumo").textContent = resumo;
  renderResultados(false);
}

const POR_PAGINA = 40;
function renderResultados(mais) {
  const ul = $("#resultados");
  if (!st.achados.length) {
    ul.innerHTML = `<li class="nada">Nada encontrado${st.loja || st.sec ? " com esses filtros" : ""}.<br>Tente outra palavra, como só “arroz”.</li>`;
    $("#mais").hidden = true;
    return;
  }
  const ini = mais ? st.mostrando : 0;
  const fim = Math.min(st.achados.length, ini + POR_PAGINA);
  const html = st.achados.slice(ini, fim).map((a, k) => itemHTML(a, ini + k)).join("");
  if (mais) ul.insertAdjacentHTML("beforeend", html); else ul.innerHTML = html;
  st.mostrando = fim;
  $("#mais").hidden = fim >= st.achados.length;
  $("#mais").textContent = `Mostrar mais (${(st.achados.length - fim).toLocaleString("pt-BR")})`;
}

function itemHTML(a, idx) {
  const { p, ofs } = a;
  const o = a.principal;
  const l = loja(o[0]);
  const kg = porKg(p, o[1]);
  const maior = ofs[ofs.length - 1][1];
  let selo = "";
  if (ofs[0] !== o && ofs[0][1] < o[1] - 0.005) selo = `<span class="selo caro">${esc(loja(ofs[0][0]).nome)} ${brl(ofs[0][1])}</span>`;
  else if (ofs.length > 1 && maior - o[1] >= 0.01) selo = `<span class="selo eco">${Math.round(100 * (maior - o[1]) / maior)}% mais barato</span>`;
  else if (o[2]) selo = `<span class="selo promo">oferta</span>`;
  return `<li><button class="produto" data-idx="${idx}">
    ${thumb(p)}
    <span class="p-info">
      <span class="p-nome">${esc(p.nome)}</span>
      <span class="p-loja">${avatar(l, true)}${esc(l.nome)}</span>
      ${kg ? `<span class="p-kg num">${brl(kg)}/${unKg(p)}</span>` : ""}
      ${selo}
    </span>
    <span class="p-preco">
      <span class="preco">${brl(o[1])}</span>
      ${o[2] ? `<span class="preco-de">${brl(o[2])}</span>` : ""}
    </span>
  </button></li>`;
}

function achadoDe(idx) {
  return String(idx).startsWith("d") ? st.destaques[+idx.slice(1)] : st.achados[+idx];
}
for (const id of ["#resultados", "#destaques"]) {
  $(id).addEventListener("click", e => {
    const b = e.target.closest(".produto");
    if (b) abrirFolha(achadoDe(b.dataset.idx).p);
  });
}

// ---------------------------------------------------------------- detalhe (folha de baixo)
const folha = $("#folha");
let produtoAberto = null;
function abrirFolha(p) {
  produtoAberto = p;
  renderFolha();
  folha.showModal();
  folha.scrollTop = 0;
}
// coleta mais antiga entre as lojas desse produto (a data mostrada nunca é mais nova do que o dado)
const coleta = ofs => ofs.map(o => loja(o[0]).atualizado).sort()[0];
function renderFolha() {
  const p = produtoAberto;
  const ofs = p.ofs, menor = ofs[0][1], maior = ofs[ofs.length - 1][1];
  const naLista = st.lista.some(x => x.id === p.id);
  const kg = porKg(p, menor);
  $("#folha-conteudo").innerHTML = `
    <div class="folha-cab">
      ${thumb(p)}
      <div><h2 id="folha-nome">${esc(p.nome)}</h2>
        <p>${p.rot === "kg" ? "Vendido por kg" : `${p.rot ? `Embalagem ${esc(p.rot)}` : ""}${p.rot && kg ? " · " : ""}${kg ? `a partir de ${brl(kg)}/${unKg(p)}` : ""}`}</p></div>
    </div>
    <div class="folha-corpo">
      ${ofs.length > 1 && maior - menor >= 0.01 ? `<div class="resumo-eco">💰 <span>Comprando no <b>${esc(loja(ofs[0][0]).nome)}</b> você economiza
        <b>${brl(maior - menor)}</b> em relação à loja mais cara.</span></div>` : ofs.length === 1 ? `<p class="mudo" style="font-size:.82rem;margin:4px 0 8px">Só encontrado nesta loja.</p>` : ""}
      <ul class="ofertas">${ofs.map((o, k) => {
        const l = loja(o[0]);
        return `<li class="oferta ${k === 0 ? "melhor" : ""}">
          ${avatar(l)}
          <span><span class="nome-loja">${esc(l.nome)}</span>${k === 0 && ofs.length > 1 ? ` <span class="selo eco">menor preço</span>` : ""}
            ${o[2] ? ` <span class="selo promo">oferta</span>` : ""}
            <div class="barra"><i style="width:${Math.max(8, 100 * o[1] / maior)}%;background:${l.cor}"></i></div></span>
          <span class="v"><span class="preco">${brl(o[1])}</span>${o[2] ? `<div class="preco-de">${brl(o[2])}</div>` : ""}</span>
          <a class="ir" href="${esc(urlOferta(o))}" target="_blank" rel="noopener" aria-label="Ver no site do ${esc(l.nome)}">${icone("link")}</a>
        </li>`;
      }).join("")}</ul>
      <p class="nota-preco">Preços copiados dos sites das lojas em ${dataBR(coleta(ofs))} às ${hora(coleta(ofs))}.
        Podem ter mudado: vale o preço da loja na hora da compra. Toque em ${icone("link")} para conferir no site.</p>
      ${secaoDe(p) === "Farmácia" ? `<div class="dica remedio">⚕️ <span>A automedicação pode ser prejudicial à saúde. <b>Consulte um médico ou farmacêutico.</b></span></div>` : ""}
      <button class="botao largo ${naLista ? "sec" : ""}" id="botao-lista">
        ${naLista ? `${icone("ok")} Na lista — tirar` : `${icone("mais")} Adicionar à lista`}</button>
    </div>`;
}
folha.addEventListener("click", e => {
  if (e.target === folha) folha.close();   // toque fora
  if (e.target.closest("#botao-lista")) {
    const add = alternarLista(produtoAberto);
    avisar(add ? "Adicionado à lista" : "Removido da lista");
    renderFolha();
  }
});
$("#fechar-folha").addEventListener("click", () => folha.close());

// ---------------------------------------------------------------- lista
function atualizarBadge() {
  const b = $("#n-lista");
  b.textContent = st.lista.length;
  b.hidden = !st.lista.length;
}
function alternarLista(p) {
  const i = st.lista.findIndex(x => x.id === p.id);
  if (i >= 0) st.lista.splice(i, 1); else st.lista.push({ id: p.id, nome: p.nome });
  guardar("lista-vr", st.lista);
  atualizarBadge();
  return i < 0;
}

function renderLista() {
  const vazio = !st.lista.length;
  $("#lista-vazia").hidden = !vazio;
  $("#lista-box").hidden = vazio;
  $("#lista-itens").innerHTML = st.lista.map((x, k) => {
    const p = st.porId?.get(x.id);
    const o = p?.ofs[0];
    return `<li><span class="nome">${esc(x.nome)}
        <small>${o ? `${avatar(loja(o[0]), true)} mais barato no ${esc(loja(o[0]).nome)}` : "não encontrado na última coleta"}</small></span>
      <span class="preco" style="font-size:.95rem">${o ? brl(o[1]) : "—"}</span>
      <button class="remover" data-k="${k}" aria-label="Remover">${icone("x")}</button></li>`;
  }).join("");

  const res = $("#lista-resultado");
  const itens = st.lista.map(x => st.porId?.get(x.id)).filter(Boolean);
  if (!itens.length) { res.innerHTML = ""; return; }
  // total em cada loja + combinação ótima (cada item onde é mais barato)
  const totais = st.lojas.map((l, i) => ({ l, i, total: 0, tem: 0 }));
  let otimo = 0;
  const onde = {};
  for (const p of itens) {
    otimo += p.ofs[0][1];
    const nome = loja(p.ofs[0][0]).nome;
    onde[nome] = (onde[nome] || 0) + 1;
    for (const t of totais) {
      const o = p.ofs.find(o => o[0] === t.i);
      if (o) { t.total += o[1]; t.tem++; }
    }
  }
  totais.sort((a, b) => b.tem - a.tem || a.total - b.total);
  const completo = totais.find(t => t.tem === itens.length);
  res.innerHTML = `
    <div class="heroi">
      <div class="r">Comprando cada item onde é mais barato</div>
      <div class="grande">${brl(otimo)}</div>
      <div class="r estimativa">Estimativa com os preços dos sites. Na loja pode sair diferente.</div>
      <div class="onde">${Object.entries(onde).map(([n, q]) => `<span>${esc(n)}: ${q} ite${q > 1 ? "ns" : "m"}</span>`).join("")}</div>
      ${completo && completo.total - otimo >= 0.01 ? `<div class="dica-loja">Tudo numa loja só: <b>${esc(completo.l.nome)}</b>, ${brl(completo.total)} (${brl(completo.total - otimo)} a mais).</div>`
        : completo ? `<div class="dica-loja">Dá para comprar tudo no <b>${esc(completo.l.nome)}</b> por esse preço.</div>` : ""}
    </div>
    <div class="card">
      <h3>Total em cada loja</h3>
      ${totais.filter(t => t.tem).map(t => `<div class="total-loja">${avatar(t.l)}
        <span><div class="nome-loja">${esc(t.l.nome)}</div>
          ${t.tem < itens.length ? `<div class="falta">tem ${t.tem} de ${itens.length} itens</div>` : `<div class="mudo" style="font-size:.75rem">tem todos os itens</div>`}</span>
        <span class="v">${t.tem ? brl(t.total) : "—"}</span></div>`).join("")}
    </div>`;
}
$("#lista-itens").addEventListener("click", e => {
  const b = e.target.closest(".remover");
  if (!b) return;
  st.lista.splice(+b.dataset.k, 1);
  guardar("lista-vr", st.lista);
  atualizarBadge();
  renderLista();
});
$("#limpar-lista").addEventListener("click", () => {
  if (!confirm("Limpar a lista inteira?")) return;
  st.lista = [];
  guardar("lista-vr", st.lista);
  atualizarBadge();
  renderLista();
});

// ---------------------------------------------------------------- combustível
const NOMES_COMB = { "GASOLINA COMUM": "Gasolina", "GASOLINA ADITIVADA": "Aditivada", "ETANOL": "Etanol",
  "DIESEL S10": "Diesel S10", "DIESEL S500": "Diesel S500", "DIESEL": "Diesel", "GNV": "GNV", "GLP": "Gás 13 kg" };
const nomeComb = p => NOMES_COMB[p] || p;

async function carregarComb() {
  if (st.comb) return;
  $("#comb-resumo").innerHTML = `<div class="esqueleto" style="height:150px;margin:12px 0"></div>`;
  try {
    st.comb = await (await fetch("data/combustiveis.json", { cache: "no-cache" })).json();
  } catch {
    $("#comb-resumo").innerHTML = `<p class="nada">Não consegui carregar os combustíveis.</p>`;
    return;
  }
  renderComb();
}
$("#chips-comb").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (b) { st.combProduto = b.dataset.p; renderComb(); }
});

function renderComb() {
  const d = st.comb, prods = d.produtos;
  if (!prods.some(p => p.produto === st.combProduto)) st.combProduto = prods[0]?.produto;
  $("#chips-comb").innerHTML = prods.map(p =>
    `<button class="chip ${p.produto === st.combProduto ? "sel" : ""}" data-p="${esc(p.produto)}">${esc(nomeComb(p.produto))}</button>`).join("");
  const p = prods.find(p => p.produto === st.combProduto);
  if (!p) return;
  const h = p.historico, ult = h[h.length - 1], ant = h[h.length - 2];
  const varia = ant ? ult.media - ant.media : null;
  const fmt = v => p.produto === "GLP" ? brl(v) : "R$ " + v.toFixed(2).replace(".", ",");
  const unid = p.produto === "GLP" ? "botijão" : p.produto === "GNV" ? "m³" : "litro";
  const melhor = p.postos[0];

  let dica = "";
  const gas = prods.find(x => x.produto === "GASOLINA COMUM"), eta = prods.find(x => x.produto === "ETANOL");
  if ((p.produto === "ETANOL" || p.produto === "GASOLINA COMUM") && gas && eta) {
    // etanol rende ~30% menos: só compensa custando até 70% da gasolina
    const pe = eta.historico.at(-1).media, pg = gas.historico.at(-1).media, r = pe / pg * 100;
    const preco = v => "R$ " + v.toFixed(2).replace(".", ",");
    dica = `<div class="dica">⛽ <span><b>Hoje vale mais a pena abastecer com ${r <= 70 ? "etanol" : "gasolina"}.</b>
      O etanol (${preco(pe)}) custa ${r.toFixed(0)}% do preço da gasolina (${preco(pg)}).
      Como o etanol rende menos, ele só compensa quando custa até 70% da gasolina${r <= 70 ? ", e está abaixo disso" : ""}.</span></div>`;
  }
  $("#comb-resumo").innerHTML = `
    <div class="kpi-principal">
      <div class="r">Menor preço por ${unid} · semana de ${dataBR(d.semana.inicio)} a ${dataBR(d.semana.fim)}</div>
      <div class="grande">${fmt(ult.menor)}</div>
      ${melhor ? `<div class="onde">${esc(melhor.posto)} <span class="mudo">· ${esc(melhor.bairro || "")}</span></div>` : ""}
      <div class="kpi-linha">
        <div><div class="r mudo">Média da cidade</div><div class="v">${fmt(ult.media)}</div>
          ${varia != null ? `<div class="s ${varia > 0.005 ? "sobe" : varia < -0.005 ? "desce" : "mudo"}">${varia > 0.005 ? "▲" : varia < -0.005 ? "▼" : "="} ${fmt(Math.abs(varia))} na semana</div>` : ""}</div>
        <div><div class="r mudo">Mais caro</div><div class="v">${fmt(ult.maior)}</div>
          <div class="s mudo">${p.postos.length} postos pesquisados</div></div>
      </div>
    </div>${dica}`;
  $("#comb-titulo").textContent = `${nomeComb(p.produto)}: do mais barato ao mais caro`;
  $("#comb-postos").innerHTML = p.postos.map((x, k) => `<li><span class="pos">${k + 1}</span>
    <a class="info" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${x.endereco}, ${x.bairro}, Volta Redonda RJ`)}">
      <div>${esc(x.posto)}</div><div>${icone("mapa")} ${esc(x.bairro || "")} · ${esc(x.bandeira || "")} · ${dataBR(x.data)}</div></a>
    <span class="v">${fmt(x.preco)}</span></li>`).join("");
  $("#comb-grafico").innerHTML = grafico(h, fmt);
}

function grafico(h, fmt) {
  if (h.length < 2) return `<p class="mudo" style="font-size:.85rem">Histórico insuficiente.</p>`;
  const W = 340, H = 160, pl = 4, pr = 4, pt = 18, pb = 22;
  const vals = h.flatMap(x => [x.menor, x.media]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const folga = Math.max((hi - lo) * .15, .03);
  lo -= folga; hi += folga;
  const x = i => pl + i * (W - pl - pr) / (h.length - 1);
  const y = v => pt + (hi - v) * (H - pt - pb) / (hi - lo);
  const caminho = k => h.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const area = caminho("menor") + `L${x(h.length - 1)},${H - pb}L${x(0)},${H - pb}Z`;
  const ult = h[h.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução semanal do preço">
    <line class="grade" x1="0" x2="${W}" y1="${H - pb}" y2="${H - pb}"/>
    <path d="${area}" class="area-menor" opacity=".7"/>
    <path d="${caminho("media")}" class="linha-media" fill="none" stroke-width="2"/>
    <path d="${caminho("menor")}" class="linha-menor" fill="none" stroke-width="2.5"/>
    <circle cx="${x(h.length - 1)}" cy="${y(ult.menor)}" r="4" class="linha-menor" fill="var(--surface)" stroke-width="2.5"/>
    <text x="${pl}" y="${H - 6}">${dataBR(h[0].semana)}</text>
    <text x="${W - pr}" y="${H - 6}" text-anchor="end">${dataBR(ult.semana)}</text>
    <text x="${W - pr - 8}" y="${y(ult.media) - 7}" text-anchor="end">${fmt(ult.media)}</text>
    <text x="${W - pr - 8}" y="${Math.min(y(ult.menor) + 16, H - pb - 3)}" text-anchor="end" style="fill:var(--good);font-weight:700">${fmt(ult.menor)}</text>
  </svg>`;
}

// ---------------------------------------------------------------- fileiras que rolam para o lado
// marca quando ainda há botões escondidos à direita (o CSS esmaece a borda) e
// deixa a roda do mouse rolar a fileira no computador
function marcarRolagem(el) {
  el.classList.toggle("tem-mais", el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
}
document.querySelectorAll(".chips.rolagem").forEach(el => {
  el.addEventListener("scroll", () => marcarRolagem(el), { passive: true });
  el.addEventListener("wheel", e => {
    if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    el.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  new MutationObserver(() => marcarRolagem(el)).observe(el, { childList: true });
  new ResizeObserver(() => marcarRolagem(el)).observe(el);
});

carregar();
