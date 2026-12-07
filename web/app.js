const $ = (s, el = document) => el.querySelector(s);
const brl = v => v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const estado = {
  mercados: [],
  desligados: new Set(),
  cesta: carregarCesta(),
  ultimaBusca: null,
};
const PALETA = ["#1f7a4d", "#d1495b", "#2e6fbd", "#e0a100", "#7a4fb3", "#e07a1f", "#178a8a", "#8a5a44"];
const cor = slug => {
  const m = estado.mercados.find(m => m.slug === slug);
  return m?.cor || PALETA[estado.mercados.findIndex(m => m.slug === slug) % PALETA.length] || "#888";
};

function carregarCesta() {
  try { return JSON.parse(localStorage.getItem("cesta-vr") || "[]"); } catch { return []; }
}
function salvarCesta() {
  try { localStorage.setItem("cesta-vr", JSON.stringify(estado.cesta)); } catch {}
  $("#cesta-count").textContent = estado.cesta.length;
}

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

// ---------------------------------------------------------------- abas
document.querySelectorAll(".aba").forEach(b => b.addEventListener("click", () => abrirAba(b.dataset.aba)));
function abrirAba(nome) {
  document.querySelectorAll(".aba").forEach(b => b.classList.toggle("ativa", b.dataset.aba === nome));
  document.querySelectorAll(".painel-aba").forEach(s => s.classList.toggle("oculto", s.id !== `aba-${nome}`));
  if (nome === "cesta") renderCesta();
  if (nome === "painel") renderPainel();
}

// ---------------------------------------------------------------- mercados
async function carregarMercados() {
  estado.mercados = await api("/api/mercados");
  const box = $("#chips-mercados");
  box.innerHTML = estado.mercados.map(m => `
    <button class="chip" data-slug="${m.slug}" title="${esc(m.loja_ref || "")}">
      <span class="ponto" style="background:${cor(m.slug)}"></span>${esc(m.nome)}
      <small style="color:var(--muted)">${m.produtos}</small>
    </button>`).join("");
  box.querySelectorAll(".chip").forEach(c => c.addEventListener("click", () => {
    const s = c.dataset.slug;
    estado.desligados.has(s) ? estado.desligados.delete(s) : estado.desligados.add(s);
    c.classList.toggle("off");
    buscar();
  }));
}

// ---------------------------------------------------------------- busca
const SUGESTOES = {
  "Mercearia": ["arroz 5kg", "feijão carioca", "café 500g", "leite integral", "açúcar refinado", "óleo de soja",
    "macarrão espaguete", "coca-cola 2l", "cerveja lata"],
  "Limpeza": ["sabão em pó", "sabão líquido", "detergente", "água sanitária", "amaciante", "desinfetante",
    "multiuso", "esponja", "papel higiênico", "saco de lixo"],
};
$("#sugestoes").innerHTML = Object.entries(SUGESTOES).map(([grupo, itens]) =>
  `<div class="grupo-sug"><span class="rotulo-sug">${grupo}</span>${itens.map(s => `<button type="button">${s}</button>`).join("")}</div>`
).join("");
$("#sugestoes").addEventListener("click", e => {
  if (e.target.tagName === "BUTTON") { $("#q").value = e.target.textContent; buscar(); }
});
$("#form-busca").addEventListener("submit", e => { e.preventDefault(); buscar(); });
$("#ordem").addEventListener("change", buscar);
$("#so-comparaveis").addEventListener("change", buscar);

async function buscar() {
  const termo = $("#q").value.trim();
  if (!termo) return;
  const ativos = estado.mercados.map(m => m.slug).filter(s => !estado.desligados.has(s));
  const params = new URLSearchParams({
    q: termo, ordem: $("#ordem").value, so_comparaveis: $("#so-comparaveis").checked,
    mercados: ativos.join(","),
  });
  $("#resumo-busca").textContent = "Buscando…";
  const dados = await api(`/api/busca?${params}`);
  estado.ultimaBusca = dados;
  const comp = dados.itens.filter(g => g.n_mercados > 1).length;
  $("#resumo-busca").textContent = dados.total
    ? `${dados.total} produto(s) encontrados — ${comp} dos exibidos com preço em mais de um mercado.`
    : "Nenhum produto encontrado. Tente um termo mais curto (ex.: \"arroz\").";
  $("#resultados").innerHTML = dados.itens.map(cardProduto).join("");
}

function cardProduto(g) {
  const max = g.maior;
  const ofertas = g.ofertas.map((o, i) => `
    <div class="oferta ${i === 0 && g.n_mercados > 1 ? "melhor" : ""}">
      <div class="barra-wrap">
        <div class="nome-m"><span class="ponto" style="width:.55rem;height:.55rem;border-radius:50%;background:${cor(o.mercado_slug)}"></span>
          ${o.url ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.mercado)}</a>` : esc(o.mercado)}</div>
        <div class="barra" style="width:${Math.max(8, 100 * o.preco / max)}%;background:${cor(o.mercado_slug)}"></div>
      </div>
      <div class="valor">${o.preco_de ? `<s>${brl(o.preco_de)}</s>` : ""}${brl(o.preco)}</div>
    </div>`).join("");
  const naCesta = estado.cesta.some(c => c.chave === g.chave);
  const meta = [g.marca, g.unidade, g.preco_por_kg_l ? `${brl(g.preco_por_kg_l)}/kg·L` : null, g.ean ? `EAN ${g.ean}` : null]
    .filter(Boolean).map(esc).join(" · ");
  return `
  <article class="card produto">
    <div class="cab">
      ${g.imagem ? `<img src="${esc(g.imagem)}" alt="" loading="lazy">` : `<div class="sem-img">🛍️</div>`}
      <div>
        <div class="titulo" data-chave="${esc(g.chave)}">${esc(g.nome)}</div>
        <div class="meta">${meta}</div>
      </div>
    </div>
    <div class="ofertas">${ofertas}</div>
    <div class="rodape-prod">
      ${g.n_mercados > 1
        ? `<span class="economia">Economize ${brl(g.economia)} (${g.economia_pct}%)</span>`
        : `<span class="unico">Só em 1 mercado</span>`}
      <button class="add ${naCesta ? "na-cesta" : ""}" data-chave="${esc(g.chave)}" data-nome="${esc(g.nome)}">${naCesta ? "✓ Na cesta" : "+ Cesta"}</button>
    </div>
  </article>`;
}

$("#resultados").addEventListener("click", e => {
  const add = e.target.closest(".add");
  if (add) {
    const { chave, nome } = add.dataset;
    const i = estado.cesta.findIndex(c => c.chave === chave);
    if (i >= 0) estado.cesta.splice(i, 1); else estado.cesta.push({ chave, nome });
    salvarCesta();
    add.classList.toggle("na-cesta", i < 0);
    add.textContent = i < 0 ? "✓ Na cesta" : "+ Cesta";
    return;
  }
  const t = e.target.closest(".titulo");
  if (t) abrirProduto(t.dataset.chave);
});

// ---------------------------------------------------------------- detalhe / histórico
let grafHist;
async function abrirProduto(chave) {
  const d = await api(`/api/produto?chave=${encodeURIComponent(chave)}`);
  $("#modal-conteudo").innerHTML = `
    <div style="display:flex;gap:1rem;align-items:center;margin-bottom:1rem">
      ${d.imagem ? `<img src="${esc(d.imagem)}" style="width:80px;height:80px;object-fit:contain;background:#fff;border-radius:8px">` : ""}
      <div><h2 style="margin:0">${esc(d.nome)}</h2>
      <div class="meta" style="color:var(--muted)">${[d.marca, d.unidade, d.ean && "EAN " + d.ean].filter(Boolean).map(esc).join(" · ")}</div></div>
    </div>
    <h2>Histórico de preços</h2>`;
  const datasets = Object.entries(d.historico).map(([slug, pts]) => ({
    label: estado.mercados.find(m => m.slug === slug)?.nome || slug,
    data: pts.map(p => ({ x: new Date(p.data).getTime(), y: p.preco })),
    borderColor: cor(slug), backgroundColor: cor(slug), stepped: true, pointRadius: 4,
  }));
  $("#modal").showModal();
  grafHist?.destroy();
  grafHist = new Chart($("#graf-hist"), {
    type: "line", data: { datasets },
    options: {
      maintainAspectRatio: false,
      scales: {
        x: { type: "linear", ticks: { callback: v => new Date(v).toLocaleDateString("pt-BR") } },
        y: { ticks: { callback: v => brl(v) } },
      },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${brl(c.parsed.y)}`,
        title: c => new Date(c[0].parsed.x).toLocaleString("pt-BR") } } },
    },
  });
}
$("#fechar-modal").addEventListener("click", () => $("#modal").close());
$("#modal").addEventListener("click", e => { if (e.target.id === "modal") $("#modal").close(); });

// ---------------------------------------------------------------- cesta
async function renderCesta() {
  const ul = $("#cesta-itens");
  if (!estado.cesta.length) {
    ul.innerHTML = `<li class="vazio" style="display:block">Sua cesta está vazia. Use “+ Cesta” nos resultados da busca.</li>`;
    $("#cesta-resultado").innerHTML = "";
    return;
  }
  ul.innerHTML = estado.cesta.map((c, i) => `<li><span>${esc(c.nome)}</span><button data-i="${i}" title="Remover">✕</button></li>`).join("");
  const r = await api("/api/cesta", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chaves: estado.cesta.map(c => c.chave) }) });
  const n = estado.cesta.length;
  const completos = r.mercados.filter(m => m.itens === n);
  const vencedor = completos.length ? completos.reduce((a, b) => a.total <= b.total ? a : b) : null;
  const nomeDe = ch => estado.cesta.find(c => c.chave === ch)?.nome || ch;
  $("#cesta-resultado").innerHTML = r.mercados.map(m => `
    <div class="linha-mercado ${vencedor && m.slug === vencedor.slug ? "vencedor" : ""}">
      <div><span class="ponto" style="display:inline-block;width:.6rem;height:.6rem;border-radius:50%;background:${cor(m.slug)}"></span>
        <strong>${esc(m.nome)}</strong> ${vencedor && m.slug === vencedor.slug ? "🏆" : ""}</div>
      <div class="total">${brl(m.total)}</div>
      <div class="det">${m.itens}/${n} itens${m.faltando.length ? ` — não encontrado: ${m.faltando.map(nomeDe).map(esc).join(", ")}` : ""}</div>
    </div>`).join("") + (r.otimo && n > 1 ? `
    <div class="otimo"><strong>Comprando cada item onde é mais barato: ${brl(r.otimo.total)}</strong>
      ${vencedor ? ` <span style="color:var(--good)">(economia de ${brl(vencedor.total - r.otimo.total)} vs. ${esc(vencedor.nome)})</span>` : ""}
      <ul>${r.otimo.itens.map(i => `<li>${esc(i.nome)} — <strong>${brl(i.preco)}</strong> no ${esc(i.mercado)}</li>`).join("")}</ul>
    </div>` : "");
}
$("#cesta-itens").addEventListener("click", e => {
  if (e.target.dataset.i != null) { estado.cesta.splice(+e.target.dataset.i, 1); salvarCesta(); renderCesta(); }
});
$("#limpar-cesta").addEventListener("click", () => { estado.cesta = []; salvarCesta(); renderCesta(); });

// ---------------------------------------------------------------- painel
let grafIndice;
async function renderPainel() {
  const d = await api("/api/painel");
  const t = d.totais;
  $("#kpis").innerHTML = [
    [estado.mercados.length, "mercados monitorados"],
    [(t.produtos || 0).toLocaleString("pt-BR"), "preços coletados (atuais)"],
    [(t.comparaveis || 0).toLocaleString("pt-BR"), "produtos comparáveis (2+ mercados)"],
    [t.ultima ? new Date(t.ultima).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—", "última coleta"],
  ].map(([v, l]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join("");

  const nome = s => estado.mercados.find(m => m.slug === s)?.nome || s;
  grafIndice?.destroy();
  grafIndice = new Chart($("#graf-indice"), {
    type: "bar",
    data: { labels: d.ranking.map(r => nome(r.mercado_slug)),
      datasets: [{ data: d.ranking.map(r => r.indice), backgroundColor: d.ranking.map(r => cor(r.mercado_slug)), borderRadius: 6 }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false },
      tooltip: { callbacks: { label: c => { const r = d.ranking[c.dataIndex];
        return `Índice ${r.indice} — ${r.produtos_comuns} produtos comparados, mais barato em ${r.vezes_mais_barato}`; } } } },
      scales: { x: {
        min: Math.floor(Math.min(90, ...d.ranking.map(r => r.indice)) - 2),
        max: Math.ceil(Math.max(110, ...d.ranking.map(r => r.indice)) + 2),
      } } },
  });

  $("#tabela-mercados").innerHTML = `<div class="tabela-wrap"><table>
    <tr><th>Mercado</th><th class="num">Produtos</th><th class="num">Mais barato em</th><th>Coleta</th></tr>
    ${estado.mercados.map(m => { const r = d.ranking.find(x => x.mercado_slug === m.slug);
      return `<tr><td><a href="${esc(m.site)}" target="_blank" rel="noopener" style="color:inherit">${esc(m.nome)}</a>
        <div style="color:var(--muted);font-size:.75rem">${esc(m.plataforma || "")} · ${esc(m.loja_ref || "")}</div></td>
        <td class="num">${m.produtos}</td><td class="num">${r ? r.vezes_mais_barato : "—"}</td>
        <td>${m.ultima_coleta ? new Date(m.ultima_coleta).toLocaleDateString("pt-BR") : "—"}</td></tr>`; }).join("")}
  </table></div>`;

  $("#maiores-dif").innerHTML = d.maiores_diferencas.length ? `<div class="tabela-wrap"><table>
    <tr><th>Produto</th><th>Mais barato</th><th class="num">Menor</th><th>Mais caro</th><th class="num">Maior</th><th class="num">Dif.</th></tr>
    ${d.maiores_diferencas.map(r => `<tr><td><a href="#" data-chave="${esc(r.chave)}" class="link-prod" style="color:inherit">${esc(r.nome)}</a></td>
      <td>${esc(r.mais_barato)}</td><td class="num" style="color:var(--good)">${brl(r.menor)}</td>
      <td>${esc(r.mais_caro)}</td><td class="num" style="color:var(--bad)">${brl(r.maior)}</td>
      <td class="num">${Math.round(100 * (r.maior - r.menor) / r.maior)}%</td></tr>`).join("")}
  </table></div>` : `<p class="vazio">Ainda não há produtos em comum entre mercados.</p>`;
}
$("#maiores-dif").addEventListener("click", e => {
  const a = e.target.closest(".link-prod"); if (a) { e.preventDefault(); abrirProduto(a.dataset.chave); }
});

// ---------------------------------------------------------------- seções (supermercados / combustíveis)
let abaMercado = "buscar";
document.querySelectorAll(".secao").forEach(b => b.addEventListener("click", () => abrirSecao(b.dataset.secao)));
function abrirSecao(secao) {
  document.querySelectorAll(".secao").forEach(b => b.classList.toggle("ativa", b.dataset.secao === secao));
  $("#abas-mercado").classList.toggle("oculto", secao !== "mercado");
  if (secao === "mercado") return abrirAba(abaMercado);
  document.querySelectorAll(".painel-aba").forEach(s => s.classList.toggle("oculto", s.id !== "aba-combustivel"));
  renderCombustiveis();
}
document.querySelectorAll(".aba").forEach(b => b.addEventListener("click", () => { abaMercado = b.dataset.aba; }));

// ---------------------------------------------------------------- combustíveis
const brl3 = v => v == null ? "—" : "R$ " + v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NOMES_PROD = { "GASOLINA COMUM": "Gasolina comum", "GASOLINA ADITIVADA": "Gasolina aditivada", "ETANOL": "Etanol",
  "DIESEL S10": "Diesel S10", "DIESEL": "Diesel", "GNV": "GNV", "GLP": "Gás de cozinha (13 kg)" };
const nomeProd = p => NOMES_PROD[p] || p;
const BANDEIRAS = { RAIZEN: "Shell", VIBRA: "BR/Vibra", IPIRANGA: "Ipiranga", BRANCA: "Bandeira branca" };
const dataBR = s => new Date(s + "T12:00:00").toLocaleDateString("pt-BR");
const comb = { produto: "GASOLINA COMUM", resumo: null };
let grafComb;

async function renderCombustiveis() {
  const [resumo, produtos] = await Promise.all([api("/api/combustiveis/resumo"), api("/api/combustiveis/produtos")]);
  comb.resumo = resumo;
  if (!resumo.semana) {
    $("#comb-semana").textContent = "Nenhum dado importado ainda. Rode: python scrapers/anp.py";
    return;
  }
  $("#comb-semana").textContent = `Semana de ${dataBR(resumo.semana.inicio)} a ${dataBR(resumo.semana.fim)} · fonte ANP`;
  $("#chips-produtos").innerHTML = produtos.map(p =>
    `<button class="chip ${p === comb.produto ? "sel" : ""}" data-produto="${esc(p)}">${esc(nomeProd(p))}</button>`).join("");
  await renderProduto();
}

$("#chips-produtos").addEventListener("click", e => {
  const c = e.target.closest(".chip"); if (!c) return;
  comb.produto = c.dataset.produto;
  document.querySelectorAll("#chips-produtos .chip").forEach(x => x.classList.toggle("sel", x === c));
  renderProduto();
});

async function renderProduto() {
  const p = comb.produto;
  const [ranking, hist] = await Promise.all([
    api(`/api/combustiveis/ranking?produto=${encodeURIComponent(p)}`),
    api(`/api/combustiveis/historico?produto=${encodeURIComponent(p)}`),
  ]);
  const r = comb.resumo.produtos.find(x => x.produto === p);
  const unid = (r?.unidade || "").replace("R$ / ", "/");
  const varTxt = v => v == null ? "" : v === 0 ? "igual à semana anterior"
    : `<span class="${v > 0 ? "sobe" : "desce"}">${v > 0 ? "▲" : "▼"} ${brl3(Math.abs(v))} vs. semana anterior</span>`;
  const kpis = r ? [
    `<div class="kpi"><div class="l">Mais barato</div><div class="v" style="color:var(--good)">${brl3(r.menor)}</div>
      <div class="s">${esc(r.posto_mais_barato)} · ${esc(r.bairro_mais_barato || "")}</div></div>`,
    `<div class="kpi"><div class="l">Média na cidade (${r.postos} postos)</div><div class="v">${brl3(r.media)}</div>
      <div class="s">${varTxt(r.variacao)}</div></div>`,
    `<div class="kpi"><div class="l">Mais caro</div><div class="v" style="color:var(--bad)">${brl3(r.maior)}</div>
      <div class="s">diferença de ${brl3(r.maior - r.menor)} ${unid}</div></div>`,
  ] : [];
  const ex = comb.resumo.etanol_x_gasolina;
  if (ex) kpis.push(`<div class="kpi dica"><div class="l">Etanol ou gasolina?</div>
    <div class="v">${ex.compensa === "etanol" ? "Etanol" : "Gasolina"}</div>
    <div class="s">Etanol custa ${ex.razao_media}% da gasolina na média (${ex.razao_menor}% nos mais baratos). Compensa etanol abaixo de 70%.</div></div>`);
  $("#comb-kpis").innerHTML = kpis.join("");

  $("#comb-titulo-ranking").textContent = `Ranking — ${nomeProd(p)}`;
  const max = Math.max(...ranking.map(x => x.preco)), min = Math.min(...ranking.map(x => x.preco));
  $("#comb-ranking").innerHTML = ranking.length ? ranking.map((x, i) => {
    const d = x.preco_anterior != null ? x.preco - x.preco_anterior : null;
    const largura = max > min ? 15 + 85 * (x.preco - min) / (max - min) : 100;
    return `<div class="posto ${i === 0 ? "melhor" : ""}" data-cnpj="${esc(x.cnpj)}">
      <div class="pos">${i + 1}º</div>
      <div style="min-width:0">
        <div class="posto-nome">${esc(x.fantasia || x.razao)}<span class="bandeira">${esc(BANDEIRAS[x.bandeira] || x.bandeira || "")}</span></div>
        <div class="end">${esc(x.endereco)} – ${esc(x.bairro || "")} · coletado em ${dataBR(x.data_coleta)}</div>
      </div>
      <div><div class="valor">${brl3(x.preco)}</div>
        <div class="var">${d ? `<span class="${d > 0 ? "sobe" : "desce"}">${d > 0 ? "▲" : "▼"} ${brl3(Math.abs(d))}</span>` : "&nbsp;"}</div></div>
      <div class="barra" style="width:${largura}%"></div>
    </div>`;
  }).join("") : `<p class="vazio">Sem preços recentes deste produto.</p>`;

  grafComb?.destroy();
  grafComb = new Chart($("#graf-comb"), {
    type: "line",
    data: { labels: hist.map(h => dataBR(h.semana).slice(0, 5)),
      datasets: [
        { label: "Menor", data: hist.map(h => h.menor), borderColor: "#1f7a4d", backgroundColor: "#1f7a4d", pointRadius: 2, tension: .2 },
        { label: "Média", data: hist.map(h => h.media), borderColor: "#2e6fbd", backgroundColor: "#2e6fbd", pointRadius: 2, tension: .2 },
        { label: "Maior", data: hist.map(h => h.maior), borderColor: "#d1495b", backgroundColor: "#d1495b", pointRadius: 2, tension: .2 },
      ] },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      scales: { y: { ticks: { callback: v => brl3(v) } } },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${brl3(c.parsed.y)}` } } } },
  });
}

$("#comb-ranking").addEventListener("click", e => {
  const el = e.target.closest(".posto"); if (el) abrirPosto(el.dataset.cnpj);
});

async function abrirPosto(cnpj) {
  const d = await api(`/api/combustiveis/posto?cnpj=${encodeURIComponent(cnpj)}`);
  const p = d.posto;
  const endereco = `${p.endereco} - ${p.bairro || ""}, ${p.municipio} - RJ`;
  const atuais = Object.entries(d.historico).map(([prod, pts]) => {
    const u = pts[pts.length - 1];
    return `<tr><td>${esc(nomeProd(prod))}</td><td class="num">${brl3(u.preco)}</td><td>${dataBR(u.data)}</td></tr>`;
  }).join("");
  $("#modal-conteudo").innerHTML = `
    <h2 style="margin:0">${esc(p.fantasia || p.razao)} <span class="bandeira">${esc(BANDEIRAS[p.bandeira] || p.bandeira || "")}</span></h2>
    <p class="nota" style="margin:.3rem 0 .8rem">${esc(endereco)} ·
      <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}" target="_blank" rel="noopener">ver no mapa</a></p>
    <div class="tabela-wrap"><table><tr><th>Produto</th><th class="num">Último preço</th><th>Coleta</th></tr>${atuais}</table></div>
    <h2 style="margin-top:1rem">Histórico</h2>`;
  $("#modal").showModal();
  grafHist?.destroy();
  const cores = ["#1f7a4d", "#2e6fbd", "#e0a100", "#7a4fb3", "#d1495b", "#178a8a", "#8a5a44"];
  grafHist = new Chart($("#graf-hist"), {
    type: "line",
    data: { datasets: Object.entries(d.historico).filter(([prod]) => prod !== "GLP").map(([prod, pts], i) => ({
      label: nomeProd(prod), data: pts.map(x => ({ x: new Date(x.data + "T12:00:00").getTime(), y: x.preco })),
      borderColor: cores[i % cores.length], backgroundColor: cores[i % cores.length], stepped: true, pointRadius: 2 })) },
    options: { maintainAspectRatio: false,
      scales: { x: { type: "linear", ticks: { callback: v => new Date(v).toLocaleDateString("pt-BR").slice(0, 5) } },
                y: { ticks: { callback: v => brl3(v) } } },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${brl3(c.parsed.y)}`,
        title: c => new Date(c[0].parsed.x).toLocaleDateString("pt-BR") } } } },
  });
}

// ---------------------------------------------------------------- init
const css = getComputedStyle(document.documentElement);
Chart.defaults.color = css.getPropertyValue("--muted").trim();
Chart.defaults.borderColor = css.getPropertyValue("--line").trim();
salvarCesta();
carregarMercados().then(() => { $("#q").value = "arroz"; buscar(); });
