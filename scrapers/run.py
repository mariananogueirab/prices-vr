"""Executa a coleta de preços.

Uso:
    python run.py                      # todos os mercados, termos padrão
    python run.py --mercados atacadao,spani --termos "arroz,café"
"""
from __future__ import annotations

import argparse
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from common import TERMOS_PADRAO, Gravador, pausa

MERCADOS = ["atacadao", "bramil", "royal", "spani"]


def criar(slug: str, paginas: int):
    if slug == "atacadao":
        from atacadao import Atacadao, INFO
        return Atacadao(max_paginas=paginas), INFO   # 50 itens/página
    from vipcommerce import VipCommerce, LOJAS
    cfg = LOJAS[slug]
    info = {k: cfg[k] for k in ("slug", "nome", "site", "plataforma", "loja_ref", "cor")}
    return VipCommerce(slug, max_paginas=paginas * 3), info  # 20 itens/página


def coletar(slug: str, termos: list[str], paginas: int) -> str:
    t0 = time.time()
    scraper, info = criar(slug, paginas)
    g = Gravador(**info)
    erros = []
    try:
        for termo in termos:
            try:
                n = sum(g.gravar(it, termo) for it in scraper.buscar(termo))
                g.conn.commit()
                print(f"[{slug}] {termo!r}: +{n} (total {len(g.vistos)})", flush=True)
            except Exception as e:  # um termo com erro não derruba a coleta
                g.conn.rollback()
                erros.append(f"{termo}: {e}")
                print(f"[{slug}] ERRO em {termo!r}: {e}", flush=True)
            pausa(1.0)
    finally:
        if hasattr(scraper, "fechar"):
            scraper.fechar()
        g.fechar("; ".join(erros)[:2000] or None)
    return f"{slug}: {len(g.vistos)} produtos em {time.time() - t0:.0f}s, {len(erros)} erro(s)"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mercados", default=",".join(MERCADOS))
    ap.add_argument("--termos", default=None, help="lista separada por vírgula")
    ap.add_argument("--paginas", type=int, default=8,
                    help="limite de páginas de 50 itens por termo (padrão 8 = até 400 itens, cobre o catálogo inteiro)")
    a = ap.parse_args()
    termos = [t.strip() for t in a.termos.split(",")] if a.termos else TERMOS_PADRAO
    slugs = [s for s in a.mercados.split(",") if s]
    # cada mercado roda em paralelo (sites diferentes); dentro de cada um, as requisições são sequenciais
    with ThreadPoolExecutor(max_workers=len(slugs)) as ex:
        futs = {ex.submit(coletar, s, termos, a.paginas): s for s in slugs}
        for f, s in futs.items():
            try:
                print("OK", f.result())
            except Exception:
                print("FALHOU", s)
                traceback.print_exc()


if __name__ == "__main__":
    sys.exit(main())
