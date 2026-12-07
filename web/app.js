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

const ICONES = { "Açougue": "🥩", "Peixaria": "🐟", "Hortifruti": "🥬", "Mercearia": "🍚", "Laticínios": "🧀",
  "Bebidas": "🥤", "Limpeza": "🧴", "Higiene": "🪥", "Pet": "🐾" };
let SECOES_NOMES = [];
const ORDEM_SECOES = ["Açougue", "Peixaria", "Hortifruti", "Mercearia", "Laticínios", "Bebidas", "Limpeza", "Higiene", "Pet"];

const st = {
  lojas: [], produtos: [], secoes: {}, ranking: [],
  loja: new URLSearchParams(location.search).get("loja"),   // loja escolhida (null = todas)
  lista: recuperar("lista-vr", []),
  achados: [], mostrando: 0, aberto: null,
  comb: null, combProduto: "GASOLINA COMUM",
};

// ---------------------------------------------------------------- navegação
document.querySelectorAll(".aba").forEach(b => b.addEventListener("click", () => abrir(b.dataset.tela)));
function abrir(tela) {
  document.querySelectorAll(".aba").forEach(b => b.classList.toggle("ativa", b.dataset.tela === tela));
  document.querySelectorAll(".tela").forEach(s => s.hidden = s.id !== `tela-${tela}`);
  if (tela === "lista") renderLista();
  if (tela === "combustivel") carregarComb();
  scrollTo(0, 0);
}

// ---------------------------------------------------------------- dados
async function carregar() {
  $("#resultados").innerHTML = `<li class="carregando">Carregando preços…</li>`;
  try {
    const r = await fetch("data/mercados.json", { cache: "no-cache" });
    const d = await r.json();
    st.lojas = d.lojas;
    st.secoes = d.secoes;
    SECOES_NOMES = Object.keys(d.secoes);   // p.sec é o índice nesta ordem
    st.ranking = d.ranking;
    st.produtos = d.produtos.map((p, i) => ({
      i, nome: p[0], rot: p[1], ub: p[2], qb: p[3], sec: p[4], img: p[5], ofs: p[6],
      txt: norm(p[0]), id: p[0] + "|" + p[1],
    }));
    st.porId = new Map(st.produtos.map(p => [p.id, p]));
    $("#atualizado").textContent = "atualizado " + dataBR(d.atualizado);
    $("#resultados").innerHTML = "";
    renderLojas();
    renderSecoes();
    renderRanking();
    atualizarBadge();
    if (!st.lojas.some(l => l.id === st.loja)) st.loja = null;
    $("#q").value = new URLSearchParams(location.search).get("q") || "";
    renderLojas();
    const sel = $("#chips-lojas .chip.sel");
    if (sel) $("#chips-lojas").scrollLeft = sel.offsetLeft - 16;
    buscar();
  } catch (e) {
    $("#resultados").innerHTML = `<li class="carregando">Não consegui carregar os preços. Tente recarregar a página.</li>`;
  }
}

const loja = i => st.lojas[i];
const urlOferta = o => loja(o[0]).url + o[3];
const imgProduto = p => p.img ? loja(p.img[0]).img + p.img[1] : null;
const ativas = p => p.ofs;
const porKg = (p, preco) => (p.qb > 0 && (p.ub === "g" || p.ub === "ml")) ? preco / p.qb * 1000 : null;
const idxLoja = id => st.lojas.findIndex(l => l.id === id);

// ---------------------------------------------------------------- filtro de loja (uma de cada vez)
function renderLojas() {
  $("#chips-lojas").innerHTML = `<button class="chip ${st.loja ? "" : "sel"}" data-id="">Todas</button>` +
    st.lojas.map(l => `
    <button class="chip ${st.loja === l.id ? "sel" : ""}" data-id="${l.id}" title="${esc(l.loja)}">
      <span class="ponto" style="background:${l.cor}"></span>${esc(l.nome)}</button>`).join("");
}
function escolherLoja(id) {
  st.loja = id || null;
  renderLojas();
  const sel = $("#chips-lojas .chip.sel");
  if (sel) $("#chips-lojas").scrollLeft = sel.offsetLeft - 16;
  buscar();
  scrollTo(0, 0);
}
$("#chips-lojas").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (b) escolherLoja(b.dataset.id === st.loja ? "" : b.dataset.id);
});
$("#ranking").addEventListener("click", e => {
  const li = e.target.closest("li[data-id]");
  if (li) escolherLoja(li.dataset.id);
});

function renderSecoes() {
  const nomes = ORDEM_SECOES.filter(s => st.secoes[s]);
  $("#secoes").innerHTML = nomes.map(s => `<button class="chip" data-sec="${s}">${ICONES[s] || ""} ${s}</button>`).join("");
}
$("#secoes").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (!b) return;
  const ja = b.classList.contains("sel");
  document.querySelectorAll("#secoes .chip").forEach(c => c.classList.remove("sel"));
  // seção escolhida filtra os produtos e mostra atalhos de busca dela
  st.sec = ja ? null : b.dataset.sec;
  b.classList.toggle("sel", !ja);
  $("#sugestoes").innerHTML = ja ? "" : st.secoes[b.dataset.sec].map(t => `<button class="chip">${esc(t)}</button>`).join("");
  buscar();
});
$("#sugestoes").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (b) { $("#q").value = b.textContent; buscar(); $("#q").blur(); }
});

// ---------------------------------------------------------------- busca
let timer;
$("#q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(buscar, 200); });
$("#form-busca").addEventListener("submit", e => { e.preventDefault(); buscar(); $("#q").blur(); });
$("#limpar-q").addEventListener("click", () => { $("#q").value = ""; buscar(); $("#q").focus(); });
$("#ordem").addEventListener("change", buscar);
$("#mais").addEventListener("click", () => renderResultados(true));

function buscar() {
  const termo = $("#q").value.trim();
  $("#limpar-q").hidden = !termo;
  const temBusca = termo.length >= 2 || !!st.loja || !!st.sec;
  const secIdx = st.sec ? SECOES_NOMES.indexOf(st.sec) : -1;
  $("#inicio").hidden = temBusca;
  $("#ordem").hidden = !temBusca;
  const url = new URLSearchParams();
  if (termo) url.set("q", termo);
  if (st.loja) url.set("loja", st.loja);
  history.replaceState(null, "", url.size ? `?${url}` : location.pathname);
  if (!temBusca) { st.achados = []; $("#resultados").innerHTML = ""; $("#resumo").textContent = ""; $("#mais").hidden = true; return; }

  const toks = termo.length >= 2 ? norm(termo).split(/\s+/).filter(Boolean) : [];
  const li = st.loja ? idxLoja(st.loja) : -1;
  const ordem = $("#ordem").value;
  const achados = [];
  for (const p of st.produtos) {
    if (secIdx >= 0 && p.sec !== secIdx) continue;
    if (!toks.every(t => p.txt.includes(t))) continue;
    const ofs = ativas(p);
    // com loja escolhida: só produtos dela, mostrando o preço dela
    const principal = li >= 0 ? ofs.find(o => o[0] === li) : ofs[0];
    if (!principal) continue;
    const menor = principal[1], maior = ofs[ofs.length - 1][1];
    achados.push({ p, ofs, principal, menor, kg: porKg(p, menor), dif: maior - ofs[0][1],
                   comeca: toks.length && p.txt.startsWith(toks[0]) ? 0 : 1 });
  }
  const ord = {
    relevancia: toks.length
      ? (a, b) => (b.ofs.length > 1) - (a.ofs.length > 1) || a.comeca - b.comeca || b.ofs.length - a.ofs.length || a.menor - b.menor
      // sem termo (navegando uma loja/seção): por seção, mercearia primeiro, depois nome
      : (a, b) => a.p.sec - b.p.sec || a.p.txt.localeCompare(b.p.txt),
    preco: (a, b) => a.menor - b.menor,
    kg: (a, b) => (a.kg == null) - (b.kg == null) || (a.kg ?? 0) - (b.kg ?? 0),
    economia: (a, b) => b.dif - a.dif,
  }[ordem];
  achados.sort(ord);
  st.achados = achados;
  st.aberto = null;
  const comp = achados.filter(a => a.ofs.length > 1).length;
  const nomeLoja = (st.sec ? ` em ${st.sec}` : "") + (li >= 0 ? ` no ${loja(li).nome}` : "");
  const maisBaratoOutra = li >= 0 ? achados.filter(a => a.ofs[0][1] < a.principal[1] - 0.005).length : 0;
  $("#resumo").textContent = achados.length
    ? `${achados.length.toLocaleString("pt-BR")} produto${achados.length > 1 ? "s" : ""}${nomeLoja}` +
      (li >= 0 ? (comp ? ` · ${maisBaratoOutra} mais barato${maisBaratoOutra === 1 ? "" : "s"} em outra loja` : "")
               : (comp ? ` · ${comp} em 2+ lojas` : ""))
    : "Nada encontrado. Tente outra palavra (ex.: só “arroz”).";
  renderResultados(false);
}

const POR_PAGINA = 40;
function renderResultados(mais) {
  const ul = $("#resultados");
  const ini = mais ? st.mostrando : 0;
  const fim = Math.min(st.achados.length, ini + POR_PAGINA);
  const html = st.achados.slice(ini, fim).map((a, k) => itemHTML(a, ini + k)).join("");
  if (mais) ul.insertAdjacentHTML("beforeend", html); else ul.innerHTML = html;
  st.mostrando = fim;
  $("#mais").hidden = fim >= st.achados.length;
}

function itemHTML(a, idx) {
  const { p, ofs } = a;
  const melhor = a.principal;
  const img = imgProduto(p);
  const kg = a.kg ? `<span>${brl(a.kg)}/${p.ub === "ml" ? "L" : "kg"}</span>` : "";
  const outraMaisBarata = ofs[0] !== melhor && ofs[0][1] < melhor[1] - 0.005;
  const outras = outraMaisBarata
    ? `<span class="tag caro">${esc(loja(ofs[0][0]).nome)}: ${brl(ofs[0][1])}</span>`
    : ofs.length > 1 ? `<span class="tag">${st.loja ? "mais barato" : `${ofs.length} lojas`}</span>` : "";
  return `<li class="produto" data-idx="${idx}">
    <button class="linha" aria-expanded="false">
      ${img ? `<img class="thumb" loading="lazy" src="${esc(img)}" alt="">` : `<span class="thumb vazio">${ICONES[SECOES_NOMES[p.sec]] || "🛒"}</span>`}
      <span>
        <span class="nome">${esc(p.nome)}</span>
        <span class="sub"><span class="ponto" style="background:${loja(melhor[0]).cor}"></span>${esc(loja(melhor[0]).nome)} ${outras} ${kg}</span>
      </span>
      <span class="precos">
        <div class="preco">${brl(melhor[1])}</div>
        ${melhor[2] ? `<div class="preco-de">${brl(melhor[2])}</div>` : ""}
      </span>
    </button>
  </li>`;
}

$("#resultados").addEventListener("click", e => {
  const li = e.target.closest(".produto");
  if (!li) return;
  if (e.target.closest(".add")) { alternarLista(st.achados[+li.dataset.idx].p); renderDetalhe(li); return; }
  if (!e.target.closest(".linha")) return;
  const aberto = li.querySelector(".detalhe");
  document.querySelectorAll(".produto .detalhe").forEach(d => d.remove());
  document.querySelectorAll(".produto .linha").forEach(b => b.setAttribute("aria-expanded", "false"));
  if (!aberto) renderDetalhe(li);
});

function renderDetalhe(li) {
  const a = st.achados[+li.dataset.idx];
  const { p, ofs } = a;
  const naLista = st.lista.some(x => x.id === p.id);
  li.querySelector(".detalhe")?.remove();
  li.querySelector(".linha").setAttribute("aria-expanded", "true");
  li.insertAdjacentHTML("beforeend", `<div class="detalhe">
    ${p.rot ? `<p class="mudo pequeno" style="margin:8px 0 0">Embalagem: ${esc(p.rot)}</p>` : ""}
    <ul class="ofertas">${ofs.map((o, k) => `<li class="${k === 0 ? "melhor" : ""}">
      <span class="loja"><span class="ponto" style="background:${loja(o[0]).cor}"></span>${esc(loja(o[0]).nome)}</span>
      ${o[2] ? `<span class="preco-de">${brl(o[2])}</span>` : ""}
      <span class="v">${brl(o[1])}</span>
      <a href="${esc(urlOferta(o))}" target="_blank" rel="noopener">ver ↗</a></li>`).join("")}</ul>
    <div class="acoes"><button class="botao add ${naLista ? "sec" : ""}">${naLista ? "✓ Na lista (tirar)" : "+ Lista"}</button></div>
  </div>`);
}

// ---------------------------------------------------------------- ranking
function renderRanking() {
  const max = Math.max(...st.ranking.map(r => r.indice), 101);
  const min = Math.min(...st.ranking.map(r => r.indice), 99);
  $("#ranking").innerHTML = st.ranking.map((r, k) => {
    const l = loja(r.loja);
    const w = 20 + 80 * (r.indice - min) / (max - min || 1);
    return `<li data-id="${l.id}" role="button" tabindex="0" title="Ver tudo do ${esc(l.nome)}"><span class="pos">${k + 1}</span>
      <span class="barra">${esc(l.nome)} <span class="mudo pequeno">· ${r.comuns} produtos</span><i style="width:${w}%;background:${l.cor}"></i></span>
      <span class="num">${r.indice.toFixed(1)}</span><span class="mudo">›</span></li>`;
  }).join("");
  $("#fontes").innerHTML = "Lojas de Volta Redonda: " + st.lojas.map(l =>
    `<a href="${esc(l.site)}" target="_blank" rel="noopener">${esc(l.nome)}</a> (${dataBR(l.atualizado)})`).join(" · ");
}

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
}

function renderLista() {
  const ul = $("#lista-itens");
  $("#lista-vazia").hidden = st.lista.length > 0;
  $("#limpar-lista").hidden = !st.lista.length;
  ul.innerHTML = st.lista.map((x, k) => {
    const p = st.porId?.get(x.id);
    const menor = p ? ativas(p)[0] : null;
    return `<li><span class="nome">${esc(x.nome)}</span>
      <span class="v">${menor ? brl(menor[1]) : `<span class="falta">sem preço</span>`}</span>
      <button class="remover" data-k="${k}" aria-label="Remover">×</button></li>`;
  }).join("");

  const res = $("#lista-resultado");
  const itens = st.lista.map(x => st.porId?.get(x.id)).filter(Boolean);
  if (!itens.length) { res.innerHTML = ""; return; }
  // total em cada loja + combinação ótima (cada item onde é mais barato)
  const totais = st.lojas.map(l => ({ l, total: 0, tem: 0, falta: [] }));
  let otimo = 0;
  const onde = {};
  for (const p of itens) {
    const ofs = ativas(p);
    if (ofs.length) { otimo += ofs[0][1]; (onde[loja(ofs[0][0]).nome] ??= []).push(p.nome); }
    for (const t of totais) {
      const o = ofs.find(o => loja(o[0]) === t.l);
      if (o) { t.total += o[1]; t.tem++; } else t.falta.push(p.nome);
    }
  }
  totais.sort((a, b) => b.tem - a.tem || a.total - b.total);
  const completo = totais.filter(t => !t.falta.length);
  res.innerHTML = `
    <div class="card destaque">
      <h2>Comprando cada item onde é mais barato</h2>
      <div class="grande">${brl(otimo)}</div>
      <p class="pequeno" style="margin:.4rem 0 0">${Object.entries(onde).map(([n, ps]) => `<b>${esc(n)}</b>: ${ps.length} ite${ps.length > 1 ? "ns" : "m"}`).join(" · ")}</p>
      ${completo.length && completo[0].total - otimo >= 0.01 ? `<p class="pequeno mudo" style="margin:.3rem 0 0">Numa loja só, o melhor é <b>${esc(completo[0].l.nome)}</b> (${brl(completo[0].total)}) — ${brl(completo[0].total - otimo)} a mais.</p>` : ""}
    </div>
    <div class="card">
      <h2>Total em cada loja</h2>
      ${totais.map(t => `<div class="total-loja">
        <span><span class="ponto" style="background:${t.l.cor}"></span> ${esc(t.l.nome)}
          ${t.falta.length ? `<div class="falta">não tem ${t.falta.length} de ${itens.length}</div>` : ""}</span>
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
  "DIESEL S10": "Diesel S10", "DIESEL S500": "Diesel S500", "DIESEL": "Diesel", "GNV": "GNV", "GLP": "Gás (13 kg)" };
const nomeComb = p => NOMES_COMB[p] || p;

async function carregarComb() {
  if (st.comb) return;
  $("#comb-resumo").innerHTML = `<p class="carregando">Carregando…</p>`;
  try {
    st.comb = await (await fetch("data/combustiveis.json", { cache: "no-cache" })).json();
  } catch {
    $("#comb-resumo").innerHTML = `<p class="carregando">Não consegui carregar os combustíveis.</p>`;
    return;
  }
  renderComb();
}
$("#chips-comb").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (b) { st.combProduto = b.dataset.p; renderComb(); }
});

function renderComb() {
  const d = st.comb;
  const prods = d.produtos;
  if (!prods.some(p => p.produto === st.combProduto)) st.combProduto = prods[0]?.produto;
  $("#chips-comb").innerHTML = prods.map(p =>
    `<button class="chip ${p.produto === st.combProduto ? "sel" : ""}" data-p="${esc(p.produto)}">${esc(nomeComb(p.produto))}</button>`).join("");
  const p = prods.find(p => p.produto === st.combProduto);
  if (!p) return;
  const h = p.historico, ult = h[h.length - 1], ant = h[h.length - 2];
  const varia = ant ? ult.media - ant.media : null;
  const fmt = v => p.produto === "GLP" ? brl(v) : "R$ " + v.toFixed(2).replace(".", ",");
  const unid = p.produto === "GLP" ? "botijão" : p.produto === "GNV" ? "m³" : "litro";

  let dica = "";
  const gas = prods.find(x => x.produto === "GASOLINA COMUM"), eta = prods.find(x => x.produto === "ETANOL");
  if ((p.produto === "ETANOL" || p.produto === "GASOLINA COMUM") && gas && eta) {
    const g = gas.historico.at(-1).media, e = eta.historico.at(-1).media, r = e / g * 100;
    dica = `<div class="dica">⛽ Etanol está a <b>${r.toFixed(0)}%</b> do preço da gasolina (média). ${r < 70
      ? "<b>Compensa abastecer com etanol</b> (abaixo de 70%)." : "<b>Compensa a gasolina</b> (etanol acima de 70%)."}</div>`;
  }
  $("#comb-resumo").innerHTML = `
    <p class="mudo pequeno" style="margin:8px 0 0">Semana de ${dataBR(d.semana.inicio)} a ${dataBR(d.semana.fim)} · preço por ${unid}</p>
    <div class="kpis">
      <div class="kpi"><div class="r">Menor</div><div class="v desce">${fmt(ult.menor)}</div></div>
      <div class="kpi"><div class="r">Média</div><div class="v">${fmt(ult.media)}</div>
        ${varia != null ? `<div class="s ${varia > 0.005 ? "sobe" : varia < -0.005 ? "desce" : ""}">${varia > 0 ? "▲" : varia < 0 ? "▼" : ""} ${fmt(Math.abs(varia))} na semana</div>` : ""}</div>
      <div class="kpi"><div class="r">Maior</div><div class="v">${fmt(ult.maior)}</div></div>
    </div>${dica}`;
  $("#comb-titulo").textContent = `${nomeComb(p.produto)} — postos do mais barato ao mais caro`;
  $("#comb-postos").innerHTML = p.postos.map((x, k) => `<li><span class="pos">${k + 1}</span>
    <span class="info"><div>${esc(x.posto)}</div><div class="mudo pequeno">${esc(x.bairro || "")} · ${esc(x.bandeira || "")} · ${dataBR(x.data)}</div></span>
    <a class="v" style="color:inherit;text-decoration:none" target="_blank" rel="noopener"
       href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${x.endereco}, ${x.bairro}, Volta Redonda RJ`)}">${fmt(x.preco)}</a></li>`).join("");
  $("#comb-grafico").innerHTML = grafico(h, fmt);
}

function grafico(h, fmt) {
  if (h.length < 2) return `<p class="mudo pequeno">Histórico insuficiente.</p>`;
  const W = 340, H = 150, pl = 6, pr = 6, pt = 14, pb = 20;
  const vals = h.flatMap(x => [x.menor, x.media]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 0.01) { hi += 0.05; lo -= 0.05; }
  const x = i => pl + i * (W - pl - pr) / (h.length - 1);
  const y = v => pt + (hi - v) * (H - pt - pb) / (hi - lo);
  const linha = k => h.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const ult = h[h.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução semanal do preço">
    <path d="${linha("media")}" class="linha-media" fill="none" stroke-width="2"/>
    <path d="${linha("menor")}" class="linha-menor" fill="none" stroke-width="2.5"/>
    <text x="${pl}" y="${H - 4}">${dataBR(h[0].semana)}</text>
    <text x="${W - pr}" y="${H - 4}" text-anchor="end">${dataBR(ult.semana)}</text>
    <text x="${W - pr}" y="${y(ult.media) - 5}" text-anchor="end">${fmt(ult.media)}</text>
    <text x="${W - pr}" y="${Math.min(y(ult.menor) + 14, H - pb + 2)}" text-anchor="end">${fmt(ult.menor)}</text>
  </svg>`;
}

carregar();
