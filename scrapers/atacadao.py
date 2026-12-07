"""Atacadão (VTEX Intelligent Search) — preços da região de Volta Redonda."""
from __future__ import annotations

import requests

from common import Item, USER_AGENT, dec, pausa

BASE = "https://www.atacadao.com.br"
CEP_VR = "27260000"

INFO = dict(slug="atacadao", nome="Atacadão", site=BASE, plataforma="VTEX",
            loja_ref="Volta Redonda (CEP 27260-000)", cor="#e07a1f")


class Atacadao:
    def __init__(self, max_paginas: int = 2, por_pagina: int = 50):
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": USER_AGENT, "Accept": "application/json"})
        self.max_paginas, self.por_pagina = max_paginas, por_pagina
        r = self.s.get(f"{BASE}/api/checkout/pub/regions", params={"country": "BRA", "postalCode": CEP_VR}, timeout=30)
        r.raise_for_status()
        self.region = r.json()[0]["id"]

    def buscar(self, termo: str):
        for pag in range(1, self.max_paginas + 1):
            r = self.s.get(f"{BASE}/api/io/_v/api/intelligent-search/product_search/", params={
                "query": termo, "regionId": self.region, "count": self.por_pagina, "page": pag,
                "locale": "pt-BR", "hideUnavailableItems": "true"}, timeout=30)
            r.raise_for_status()
            prods = r.json().get("products", [])
            for p in prods:
                yield from self._itens(p)
            if len(prods) < self.por_pagina:
                break
            pausa()

    def _itens(self, p):
        for sku in p.get("items", []):
            oferta = next((s["commertialOffer"] for s in sku.get("sellers", [])
                           if (s.get("commertialOffer") or {}).get("Price")), None)
            if not oferta:
                continue
            imgs = sku.get("images") or []
            cats = p.get("categories") or []
            link = p.get("link") or ""
            yield Item(
                sku=str(sku.get("itemId")),
                nome=sku.get("nameComplete") or p.get("productName"),
                preco=dec(oferta.get("Price")),
                preco_de=dec(oferta.get("ListPrice")),
                marca=p.get("brand"),
                ean=sku.get("ean"),
                categoria=cats[0].strip("/").split("/")[-1] if cats else None,
                url=link if link.startswith("http") else BASE + link,
                imagem=imgs[0].get("imageUrl") if imgs else None,
                disponivel=(oferta.get("AvailableQuantity") or 0) > 0,
            )
