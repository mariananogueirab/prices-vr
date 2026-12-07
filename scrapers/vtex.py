"""Scraper genérico para lojas VTEX (API pública de catálogo)."""
from __future__ import annotations

import requests

from common import Item, USER_AGENT, dec, pausa


class VtexScraper:
    def __init__(self, base: str, sc: str | None = None, cookies: dict | None = None,
                 por_pagina: int = 50, max_paginas: int = 2):
        self.base = base.rstrip("/")
        self.sc = sc
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": USER_AGENT, "Accept": "application/json"})
        if cookies:
            self.s.cookies.update(cookies)
        self.por_pagina = por_pagina
        self.max_paginas = max_paginas

    def buscar(self, termo: str):
        for pag in range(self.max_paginas):
            ini = pag * self.por_pagina
            params = {"ft": termo, "_from": ini, "_to": ini + self.por_pagina - 1}
            if self.sc:
                params["sc"] = self.sc
            r = self.s.get(f"{self.base}/api/catalog_system/pub/products/search", params=params, timeout=30)
            if r.status_code not in (200, 206):
                break
            dados = r.json()
            if not dados:
                break
            for p in dados:
                yield from self._itens(p)
            if len(dados) < self.por_pagina:
                break
            pausa()

    def _itens(self, p: dict):
        for sku in p.get("items", []):
            oferta = None
            for seller in sku.get("sellers", []):
                o = seller.get("commertialOffer") or {}
                if o.get("Price"):
                    oferta = o
                    if seller.get("sellerDefault"):
                        break
            if not oferta:
                continue
            imgs = sku.get("images") or []
            unidade = None
            if sku.get("measurementUnit") and sku.get("unitMultiplier") and sku["measurementUnit"] != "un":
                unidade = f'{sku["unitMultiplier"]:g} {sku["measurementUnit"]}'
            cats = p.get("categories") or []
            yield Item(
                sku=str(sku.get("itemId")),
                nome=sku.get("nameComplete") or p.get("productName"),
                preco=dec(oferta.get("Price")),
                preco_de=dec(oferta.get("ListPrice")),
                marca=p.get("brand"),
                ean=sku.get("ean"),
                categoria=cats[0].strip("/").split("/")[-1] if cats else None,
                url=p.get("link"),
                imagem=imgs[0].get("imageUrl") if imgs else None,
                disponivel=(oferta.get("AvailableQuantity") or 0) > 0 or oferta.get("IsAvailable", False),
                unidade=unidade,
            )
