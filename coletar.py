"""Coleta os preços e gera os arquivos do site estático.

    python coletar.py                              # tudo (~20-30 min)
    python coletar.py --lojas atacadao,hortifruti  # só algumas lojas
    python coletar.py --termos "arroz,picanha"     # teste rápido com poucos termos
    python coletar.py --so-anp                     # só combustíveis
    python coletar.py --montar                     # só regera web/data a partir de dados/

Cada loja coletada vira dados/lojas/<loja>.json (guardado no repositório). Se uma loja falhar,
o arquivo anterior dela continua valendo. Depois tudo é juntado em web/data/*.json, que o site lê.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
sys.path.insert(0, str(RAIZ / "coleta"))

from comum import TERMOS, chave_produto, ean_valido, extrair_quantidade, pausa, secao_do_produto  # noqa: E402

DADOS = RAIZ / "dados"
WEB_DATA = RAIZ / "web" / "data"
LOJAS = ["atacadao", "hortifruti", "bramil", "royal", "spani", "pacheco", "venancio"]
# Reserva caso a coleta não traga o endereço (a coleta lê o endereço do próprio site da loja)
ENDERECOS = {
    "atacadao": "Rodovia dos Metalúrgicos, 1085, São Geraldo",
    "hortifruti": "Avenida Paulo de Frontin, 874, Aterrado",
    "bramil": "Rua Bartolomeu Bueno da Ribeira, 250, Santo Agostinho",
    "royal": "Avenida Antônio de Almeida, 1477, Retiro",
    "spani": "Rodovia dos Metalúrgicos, 1033, São Geraldo",
}
SECOES = list(TERMOS)
FARMACIAS = {"pacheco", "venancio"}   # aparecem na aba Farmácias do site; o resto na aba Mercados


def agora() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone(dt.timezone(dt.timedelta(hours=-3))).isoformat(timespec="minutes")


def salvar(caminho: Path, obj, compacto=False):
    caminho.parent.mkdir(parents=True, exist_ok=True)
    tmp = caminho.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        if compacto:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(obj, f, ensure_ascii=False, indent=0, separators=(",", ":"))
    os.replace(tmp, caminho)


def ler(caminho: Path, padrao=None):
    try:
        return json.loads(caminho.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return padrao


# ---------------------------------------------------------------- coleta por loja
def criar(slug: str):
    from vtex import Vtex, LOJAS as VTEX
    if slug in VTEX:
        return Vtex(slug), VTEX[slug]
    from vipcommerce import VipCommerce, LOJAS as CFG
    return VipCommerce(slug), CFG[slug]


def coletar_loja(slug: str, termos: dict[str, list[str]]) -> str:
    t0 = time.time()
    scraper, cfg = criar(slug)
    # cada loja busca só as seções que vende (farmácias: remédios e higiene; mercados: tudo menos remédio)
    secoes = cfg.get("secoes") or [s for s in SECOES if s != "Farmácia"]
    if "Busca" not in termos:
        termos = {s: t for s, t in termos.items() if s in secoes}
    itens, erros = {}, []
    try:
        for secao, lista in termos.items():
            for termo in lista:
                try:
                    n = 0
                    for it in scraper.buscar(termo):
                        if it.sku in itens or not it.preco:
                            continue
                        itens[it.sku] = [it.sku, it.nome.strip(), float(it.preco),
                                         float(it.preco_de) if it.preco_de and it.preco_de > it.preco else 0,
                                         ean_valido(it.ean) or "", it.url or "", it.imagem or "",
                                         it.unidade or "", secao]
                        n += 1
                    print(f"[{slug}] {termo!r}: +{n} (total {len(itens)})", flush=True)
                except Exception as e:  # um termo com erro não derruba a loja
                    erros.append(f"{termo}: {e}")
                    print(f"[{slug}] ERRO em {termo!r}: {e}", flush=True)
                pausa(0.8)
    finally:
        if hasattr(scraper, "fechar"):
            scraper.fechar()

    arq = DADOS / "lojas" / f"{slug}.json"
    anterior = ler(arq, {})
    n_ant = len(anterior.get("itens", []))
    # coleta muito menor que a anterior = provável bloqueio/erro: mantém a anterior
    if not itens or (n_ant and len(itens) < 0.4 * n_ant):
        return f"{slug}: só {len(itens)} itens (antes {n_ant}) — mantive a coleta anterior; {len(erros)} erro(s)"
    salvar(arq, {"id": slug, "nome": cfg["nome"], "cor": cfg["cor"], "site": cfg["site"],
                 "loja": scraper.loja_ref, "endereco": getattr(scraper, "endereco", None) or anterior.get("endereco"),
                 "atualizado": agora(), "itens": list(itens.values())})
    return f"{slug}: {len(itens)} produtos em {time.time() - t0:.0f}s, {len(erros)} erro(s)"


def coletar_anp():
    import anp
    try:
        dados = anp.coletar()
        dados["atualizado"] = agora()
        salvar(DADOS / "combustiveis.json", dados)
        print("ANP: ok", dados["semana"], flush=True)
    except Exception:
        print("ANP: falhou — mantive o arquivo anterior", flush=True)
        traceback.print_exc()


# ---------------------------------------------------------------- montagem do site
def _prefixo(strs: list[str]) -> str:
    """Maior prefixo comum (para não repetir o domínio em cada URL do JSON)."""
    strs = [s for s in strs if s]
    if not strs:
        return ""
    a, b = min(strs), max(strs)
    i = 0
    while i < len(a) and i < len(b) and a[i] == b[i]:
        i += 1
    return a[:i]


def montar():
    lojas = []
    for slug in LOJAS:
        d = ler(DADOS / "lojas" / f"{slug}.json")
        if d:
            lojas.append(d)
    grupos: dict[str, dict] = {}
    meta_lojas = []
    for li, loja in enumerate(lojas):
        for it in loja["itens"]:   # VTEX: usa a miniatura 120x120 em vez da foto grande
            it[6] = re.sub(r"(vtexassets\.com/arquivos/ids/\d+)/", r"\1-120-120/", it[6]).split("?")[0]
        pu =_prefixo([it[5] for it in loja["itens"]])
        pi = _prefixo([it[6] for it in loja["itens"]])
        meta_lojas.append({"id": loja["id"], "nome": loja["nome"], "cor": loja["cor"], "site": loja["site"],
                           "loja": loja["loja"], "endereco": loja.get("endereco") or ENDERECOS.get(loja["id"]),
                           "tipo": "farmacia" if loja["id"] in FARMACIAS else "mercado",
                           "atualizado": loja["atualizado"], "n": len(loja["itens"]),
                           "url": pu, "img": pi})
        for sku, nome, preco, preco_de, ean, url, img, unid, secao in loja["itens"]:
            img = img[len(pi):]
            rot, qb, ub = extrair_quantidade(nome)
            # vendido a peso: preço já é por kg. Só vale se o nome não traz o tamanho
            # (o Royal marca "kg" até em "Agua Coco 300ml")
            if unid == "kg" and not qb:
                rot, qb, ub = "kg", Decimal(1000), "g"
            ch = chave_produto(nome, ean, qb, ub)
            secao = secao_do_produto(nome, secao)
            if secao == "Farmácia":   # "1g" de remédio é a dose, não o tamanho: sem preço por kg/L
                rot, qb, ub = "", 0, ""
            g = grupos.setdefault(ch, {"nome": nome, "rot": rot or "", "ub": ub or "", "qb": float(qb or 0),
                                       "sec": SECOES.index(secao) if secao in SECOES else 0,
                                       "img": None, "of": {}})
            if img and not g["img"]:
                g["img"] = [li, img]
            o = g["of"].get(li)
            if o is None or preco < o[1]:
                g["of"][li] = [li, preco, preco_de, url[len(pu):]]

    produtos, indice = [], {i: [] for i in range(len(lojas))}
    for g in grupos.values():
        ofs = sorted(g["of"].values(), key=lambda o: o[1])
        produtos.append([g["nome"], g["rot"], g["ub"], g["qb"], g["sec"], g["img"] or 0, ofs])
        if len(ofs) > 1:
            media = sum(o[1] for o in ofs) / len(ofs)
            for o in ofs:
                indice[o[0]].append((o[1] / media, o[1] == ofs[0][1]))
    # ranking: preço médio de cada loja em relação à média, nos produtos vendidos em 2+ lojas
    ranking = sorted(({"loja": i, "indice": round(100 * sum(x for x, _ in v) / len(v), 1), "comuns": len(v),
                       "mais_barato": sum(1 for _, b in v if b)} for i, v in indice.items() if v),
                     key=lambda r: r["indice"])
    salvar(WEB_DATA / "mercados.json", {"atualizado": agora(), "lojas": meta_lojas, "secoes": TERMOS,
                                         "ranking": ranking, "produtos": produtos}, compacto=True)
    comb = ler(DADOS / "combustiveis.json")
    if comb:
        salvar(WEB_DATA / "combustiveis.json", comb, compacto=True)
    tam = (WEB_DATA / "mercados.json").stat().st_size / 1e6
    print(f"site: {len(produtos)} produtos de {len(lojas)} lojas, mercados.json {tam:.1f} MB", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lojas", default=",".join(LOJAS))
    ap.add_argument("--termos", help="lista separada por vírgula (teste rápido)")
    ap.add_argument("--so-anp", action="store_true")
    ap.add_argument("--montar", action="store_true", help="só regera web/data")
    a = ap.parse_args()
    if not a.montar:
        coletar_anp()
        if not a.so_anp:
            termos = {"Busca": [t.strip() for t in a.termos.split(",")]} if a.termos else TERMOS
            slugs = [s for s in a.lojas.split(",") if s]
            # cada loja em paralelo (sites diferentes); dentro de cada uma, requisições sequenciais
            with ThreadPoolExecutor(max_workers=len(slugs)) as ex:
                futs = {s: ex.submit(coletar_loja, s, termos) for s in slugs}
                for s, f in futs.items():
                    try:
                        print("OK", f.result(), flush=True)
                    except Exception:
                        print("FALHOU", s, flush=True)
                        traceback.print_exc()
    montar()


if __name__ == "__main__":
    main()
