"""API do buscador de preços (FastAPI) + serve a UI estática em /."""
from __future__ import annotations

import os
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

DSN = os.environ.get("PRECOS_DSN", "postgresql://precos:precos@localhost:5433/precos_vr")
WEB = Path(__file__).resolve().parent.parent / "web"

app = FastAPI(title="Buscador de Preços — Volta Redonda")


def q(sql: str, params=None):
    with psycopg.connect(DSN, row_factory=dict_row) as conn:
        return conn.execute(sql, params).fetchall()


def _f(v):
    return float(v) if v is not None else None


@app.get("/api/mercados")
def mercados():
    rows = q("""
        SELECT m.id, m.slug, m.nome, m.site, m.plataforma, m.loja_ref, m.cor,
               (SELECT count(*) FROM v_preco_atual v WHERE v.mercado_id = m.id) AS produtos,
               (SELECT max(fim) FROM coletas c WHERE c.mercado_id = m.id AND c.status = 'ok') AS ultima_coleta
        FROM mercados m WHERE m.ativo ORDER BY m.nome""")
    return rows


def _filtro_busca(termo: str, mercados: list[str] | None):
    conds, params = [], []
    for tok in termo.split():
        conds.append("f_unaccent(lower(v.nome || ' ' || coalesce(v.marca,''))) LIKE f_unaccent(lower(%s))")
        params.append(f"%{tok}%")
    if mercados:
        conds.append("v.mercado_slug = ANY(%s)")
        params.append(mercados)
    return (" AND ".join(conds) or "TRUE"), params


@app.get("/api/busca")
def busca(
    termo: str = Query("", alias="q"),
    mercados: str | None = None,
    ordem: str = "relevancia",
    so_comparaveis: bool = False,
    limite: int = 60,
):
    """Busca produtos e agrupa por chave de comparação (EAN ou nome normalizado)."""
    slugs = [s for s in (mercados or "").split(",") if s]
    where, params = _filtro_busca(termo.strip(), slugs)
    rows = q(f"""
        SELECT v.*, similarity(f_unaccent(lower(v.nome)), f_unaccent(lower(%s))) AS sim
        FROM v_preco_atual v
        WHERE {where} AND v.disponivel
        """, [termo, *params])

    grupos: dict[str, dict] = {}
    for r in rows:
        g = grupos.setdefault(r["chave"], {
            "chave": r["chave"], "nome": r["nome"], "marca": r["marca"], "ean": r["ean"],
            "unidade": r["unidade"], "imagem": r["imagem"], "sim": 0.0, "ofertas": [],
        })
        g["sim"] = max(g["sim"], float(r["sim"] or 0))
        if not g["imagem"] and r["imagem"]:
            g["imagem"] = r["imagem"]
        g["ofertas"].append({
            "produto_id": r["produto_id"], "mercado": r["mercado"], "mercado_slug": r["mercado_slug"],
            "nome": r["nome"], "preco": _f(r["preco"]), "preco_de": _f(r["preco_de"]),
            "preco_por_kg_l": _f(r["preco_por_kg_l"]), "url": r["url"],
            "coletado_em": r["coletado_em"].isoformat(),
        })

    out = []
    for g in grupos.values():
        # um preço por mercado (o menor, se houver duplicata de SKU)
        por_mercado: dict[str, dict] = {}
        for o in sorted(g["ofertas"], key=lambda o: o["preco"]):
            por_mercado.setdefault(o["mercado_slug"], o)
        ofs = sorted(por_mercado.values(), key=lambda o: o["preco"])
        g["ofertas"] = ofs
        g["n_mercados"] = len(ofs)
        g["menor"] = ofs[0]["preco"]
        g["maior"] = ofs[-1]["preco"]
        g["economia"] = round(g["maior"] - g["menor"], 2)
        g["economia_pct"] = round(100 * (g["maior"] - g["menor"]) / g["maior"], 1) if g["maior"] else 0
        g["preco_por_kg_l"] = ofs[0]["preco_por_kg_l"]
        out.append(g)

    if so_comparaveis:
        out = [g for g in out if g["n_mercados"] > 1]
    chaves = {
        "relevancia": lambda g: (-g["n_mercados"], -g["sim"], g["menor"]),
        "menor_preco": lambda g: g["menor"],
        "preco_kg": lambda g: (g["preco_por_kg_l"] is None, g["preco_por_kg_l"] or 0),
        "economia": lambda g: -g["economia"],
    }
    out.sort(key=chaves.get(ordem, chaves["relevancia"]))
    return {"total": len(out), "itens": out[:limite]}


@app.get("/api/produto")
def produto(chave: str):
    rows = q("""
        SELECT p.id AS produto_id, m.slug AS mercado_slug, m.nome AS mercado, m.cor, p.nome, p.marca, p.ean,
               p.unidade, p.url, p.imagem, pr.preco, pr.preco_de, pr.coletado_em
        FROM produtos p JOIN mercados m ON m.id = p.mercado_id JOIN precos pr ON pr.produto_id = p.id
        WHERE p.chave = %s ORDER BY pr.coletado_em""", (chave,))
    if not rows:
        raise HTTPException(404, "produto não encontrado")
    historico: dict[str, list] = {}
    for r in rows:
        historico.setdefault(r["mercado_slug"], []).append(
            {"data": r["coletado_em"].isoformat(), "preco": _f(r["preco"]), "preco_de": _f(r["preco_de"])})
    base = rows[-1]
    return {"chave": chave, "nome": base["nome"], "marca": base["marca"], "ean": base["ean"],
            "unidade": base["unidade"], "imagem": next((r["imagem"] for r in rows if r["imagem"]), None),
            "historico": historico}


class Cesta(BaseModel):
    chaves: list[str]


@app.post("/api/cesta")
def cesta(body: Cesta):
    """Total da cesta em cada mercado + combinação ótima (cada item no mercado mais barato)."""
    if not body.chaves:
        return {"mercados": [], "otimo": None}
    rows = q("""SELECT chave, mercado_slug, mercado, nome, min(preco) AS preco
                FROM v_preco_atual WHERE chave = ANY(%s) AND disponivel
                GROUP BY chave, mercado_slug, mercado, nome""", (body.chaves,))
    por_mercado: dict[str, dict] = {}
    melhor: dict[str, dict] = {}
    for r in rows:
        m = por_mercado.setdefault(r["mercado_slug"], {"slug": r["mercado_slug"], "nome": r["mercado"],
                                                        "total": 0.0, "itens": 0, "faltando": []})
        m["total"] += float(r["preco"])
        m["itens"] += 1
        b = melhor.get(r["chave"])
        if b is None or r["preco"] < b["preco"]:
            melhor[r["chave"]] = {"preco": r["preco"], "mercado": r["mercado"], "nome": r["nome"]}
    for m in por_mercado.values():
        presentes = {r["chave"] for r in rows if r["mercado_slug"] == m["slug"]}
        m["faltando"] = [c for c in body.chaves if c not in presentes]
        m["total"] = round(m["total"], 2)
    lista = sorted(por_mercado.values(), key=lambda m: (-m["itens"], m["total"]))
    otimo = {"total": round(sum(float(b["preco"]) for b in melhor.values()), 2),
             "itens": [{"chave": k, "nome": v["nome"], "mercado": v["mercado"], "preco": _f(v["preco"])}
                       for k, v in melhor.items()]}
    return {"mercados": lista, "otimo": otimo}


@app.get("/api/painel")
def painel():
    """Visão geral: índice de preço por mercado nos produtos que existem em 2+ mercados."""
    comuns = q("""
        WITH a AS (SELECT chave, mercado_slug, min(preco) preco FROM v_preco_atual WHERE disponivel
                   GROUP BY chave, mercado_slug),
             c AS (SELECT chave, avg(preco) media, min(preco) menor, count(*) n FROM a GROUP BY chave HAVING count(*) > 1)
        SELECT a.mercado_slug, count(*) AS produtos_comuns,
               round(avg(a.preco / c.media) * 100, 1) AS indice,
               sum(CASE WHEN a.preco = c.menor THEN 1 ELSE 0 END) AS vezes_mais_barato
        FROM a JOIN c USING (chave) GROUP BY a.mercado_slug ORDER BY indice""")
    totais = q("""SELECT count(DISTINCT produto_id) produtos, count(DISTINCT chave) chaves,
                         count(DISTINCT chave) FILTER (WHERE chave LIKE 'ean:%%') chaves_ean,
                         max(coletado_em) ultima FROM v_preco_atual""")[0]
    comparaveis = q("""SELECT count(*) n FROM (SELECT chave FROM v_preco_atual GROUP BY chave
                       HAVING count(DISTINCT mercado_slug) > 1) x""")[0]["n"]
    maiores_dif = q("""
        WITH a AS (SELECT chave, mercado, min(preco) preco, max(nome) nome, max(unidade) unidade
                   FROM v_preco_atual WHERE disponivel GROUP BY chave, mercado)
        SELECT chave, max(nome) nome, max(unidade) unidade, min(preco) menor, max(preco) maior,
               count(*) n, (array_agg(mercado ORDER BY preco))[1] mais_barato,
               (array_agg(mercado ORDER BY preco DESC))[1] mais_caro
        FROM a GROUP BY chave HAVING count(*) > 1
        ORDER BY (max(preco) - min(preco)) / max(preco) DESC LIMIT 12""")
    return {
        "ranking": [{**r, "indice": _f(r["indice"])} for r in comuns],
        "totais": {**totais, "comparaveis": comparaveis},
        "maiores_diferencas": [{**r, "menor": _f(r["menor"]), "maior": _f(r["maior"])} for r in maiores_dif],
    }


# ================================================================ combustíveis (ANP)
ORDEM_PRODUTOS = ["GASOLINA COMUM", "GASOLINA ADITIVADA", "ETANOL", "DIESEL S10", "DIESEL", "GNV", "GLP"]


def _ordem(p: str) -> int:
    return ORDEM_PRODUTOS.index(p) if p in ORDEM_PRODUTOS else 99


@app.get("/api/combustiveis/resumo")
def comb_resumo():
    """Última semana publicada: menor/média/maior por produto, variação vs. semana anterior e etanol x gasolina."""
    semanas = q("SELECT DISTINCT semana_inicio, semana_fim FROM combustivel_precos ORDER BY 1 DESC LIMIT 2")
    if not semanas:
        return {"semana": None, "produtos": []}
    atual = semanas[0]
    rows = q("""
        SELECT c.produto, max(c.unidade) unidade, count(*) postos, min(c.preco) menor, avg(c.preco) media, max(c.preco) maior,
               (array_agg(coalesce(p.fantasia, p.razao) ORDER BY c.preco))[1] posto_mais_barato,
               (array_agg(p.bairro ORDER BY c.preco))[1] bairro_mais_barato
        FROM combustivel_precos c JOIN postos p USING (cnpj)
        WHERE c.semana_inicio = %s GROUP BY c.produto""", (atual["semana_inicio"],))
    anteriores = {}
    if len(semanas) > 1:
        anteriores = {r["produto"]: float(r["media"]) for r in q(
            "SELECT produto, avg(preco) media FROM combustivel_precos WHERE semana_inicio=%s GROUP BY produto",
            (semanas[1]["semana_inicio"],))}
    produtos = []
    for r in sorted(rows, key=lambda r: _ordem(r["produto"])):
        media = float(r["media"])
        ant = anteriores.get(r["produto"])
        produtos.append({**r, "menor": _f(r["menor"]), "maior": _f(r["maior"]), "media": round(media, 3),
                         "variacao": round(media - ant, 3) if ant else None})
    by = {p["produto"]: p for p in produtos}
    etanol = None
    if "ETANOL" in by and "GASOLINA COMUM" in by:
        rm = by["ETANOL"]["media"] / by["GASOLINA COMUM"]["media"]
        rmin = by["ETANOL"]["menor"] / by["GASOLINA COMUM"]["menor"]
        etanol = {"razao_media": round(rm * 100, 1), "razao_menor": round(rmin * 100, 1),
                  "compensa": "etanol" if rm < 0.7 else "gasolina"}
    return {"semana": {"inicio": atual["semana_inicio"].isoformat(), "fim": atual["semana_fim"].isoformat()},
            "produtos": produtos, "etanol_x_gasolina": etanol}


@app.get("/api/combustiveis/ranking")
def comb_ranking(produto: str = "GASOLINA COMUM", dias: int = 21):
    """Postos com o preço mais recente do produto (coletado nos últimos `dias`), do mais barato ao mais caro."""
    rows = q("""
        SELECT v.*, (SELECT c2.preco FROM combustivel_precos c2
                     WHERE c2.cnpj = v.cnpj AND c2.produto = v.produto AND c2.data_coleta < v.data_coleta
                     ORDER BY c2.data_coleta DESC LIMIT 1) AS preco_anterior
        FROM v_combustivel_atual v
        WHERE v.produto = %s AND v.data_coleta >= (SELECT max(data_coleta) FROM combustivel_precos) - %s
        ORDER BY v.preco, v.fantasia""", (produto, dias))
    return [{**r, "preco": _f(r["preco"]), "preco_anterior": _f(r["preco_anterior"]),
             "data_coleta": r["data_coleta"].isoformat(), "semana_inicio": r["semana_inicio"].isoformat(),
             "semana_fim": r["semana_fim"].isoformat()} for r in rows]


@app.get("/api/combustiveis/produtos")
def comb_produtos():
    rows = q("SELECT DISTINCT produto FROM combustivel_precos")
    return sorted((r["produto"] for r in rows), key=_ordem)


@app.get("/api/combustiveis/historico")
def comb_historico(produto: str = "GASOLINA COMUM"):
    """Série semanal (menor, média, maior) do produto na cidade."""
    rows = q("""SELECT semana_inicio, min(preco) menor, avg(preco) media, max(preco) maior, count(*) postos
                FROM combustivel_precos WHERE produto = %s GROUP BY semana_inicio ORDER BY semana_inicio""", (produto,))
    return [{"semana": r["semana_inicio"].isoformat(), "menor": _f(r["menor"]), "media": round(float(r["media"]), 3),
             "maior": _f(r["maior"]), "postos": r["postos"]} for r in rows]


@app.get("/api/combustiveis/posto")
def comb_posto(cnpj: str):
    info = q("SELECT * FROM postos WHERE cnpj = %s", (cnpj,))
    if not info:
        raise HTTPException(404, "posto não encontrado")
    rows = q("SELECT produto, preco, data_coleta FROM combustivel_precos WHERE cnpj = %s ORDER BY data_coleta", (cnpj,))
    hist: dict[str, list] = {}
    for r in rows:
        hist.setdefault(r["produto"], []).append({"data": r["data_coleta"].isoformat(), "preco": _f(r["preco"])})
    return {"posto": info[0], "historico": dict(sorted(hist.items(), key=lambda kv: _ordem(kv[0])))}


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


app.mount("/static", StaticFiles(directory=WEB), name="static")
