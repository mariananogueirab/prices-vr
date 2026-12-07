"""Lojas VTEX (Atacadão, Hortifruti) pela API pública de busca, com o preço da loja de Volta Redonda.

A loja é descoberta pela API pública de pontos de retirada (perto de VR) e passada à busca
como região (`regionId` = base64 de "SW#<vendedor>"), igual ao que o site faz ao escolher a loja.
"""
from __future__ import annotations

import base64
import re

import requests

from comum import Item, USER_AGENT, dec, pausa

VR_COORD = "-44.10;-22.52"   # longitude;latitude de Volta Redonda

LOJAS = {
    "atacadao": dict(nome="Atacadão", site="https://www.atacadao.com.br", cor="#e07a1f",
                     prefixo="atacadaobr", cidade="Volta Redonda"),
    "hortifruti": dict(nome="Hortifruti", site="https://www.hortifruti.com.br", cor="#3a9d3a",
                       prefixo="hortifruti", cidade=None),   # pontos de retirada da Hortifruti não trazem cidade confiável
}


class Vtex:
    def __init__(self, slug: str, max_paginas: int = 8, por_pagina: int = 50):
        self.slug = slug
        self.cfg = LOJAS[slug]
        self.base = self.cfg["site"]
        self.max_paginas, self.por_pagina = max_paginas, por_pagina
        self.s = requests.Session()
        self.s.headers.update({"User-Agent": USER_AGENT, "Accept": "application/json"})
        self.endereco = None
        self.vendedor, self.loja_ref = self._loja_vr()
        self.region = base64.b64encode(f"SW#{self.vendedor}".encode()).decode()

    def _loja_vr(self) -> tuple[str, str]:
        r = self.s.get(f"{self.base}/api/checkout/pub/pickup-points", params={"geoCoordinates": VR_COORD}, timeout=30)
        r.raise_for_status()
        for it in r.json().get("items", []):
            pp = it["pickupPoint"]
            cidade = (pp.get("address") or {}).get("city") or ""
            if it.get("distance", 99) > 15:
                continue
            if self.cfg["cidade"] and self.cfg["cidade"].lower() not in cidade.lower():
                continue
            vendedor = pp["id"].split("_")[0]
            if vendedor.startswith(self.cfg["prefixo"]):
                a = pp.get("address") or {}
                self.endereco = ", ".join(x for x in (a.get("street"), a.get("number"), a.get("neighborhood")) if x)
                return vendedor, pp.get("friendlyName") or cidade
        raise RuntimeError(f"{self.slug}: loja de Volta Redonda não encontrada")

    def buscar(self, termo: str):
        for pag in range(1, self.max_paginas + 1):
            r = self.s.get(f"{self.base}/api/io/_v/api/intelligent-search/product_search/", params={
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
        link = p.get("link") or ""
        for sku in p.get("items", []):
            oferta = next((s["commertialOffer"] for s in sku.get("sellers", [])
                           if (s.get("commertialOffer") or {}).get("Price")), None)
            if not oferta or not (oferta.get("AvailableQuantity") or 0) > 0:
                continue
            imgs = sku.get("images") or []
            unidade = "kg" if (sku.get("measurementUnit") or "").lower() == "kg" else None
            yield Item(
                sku=str(sku.get("itemId")),
                nome=sku.get("nameComplete") or p.get("productName"),
                preco=dec(oferta.get("Price")),
                preco_de=dec(oferta.get("ListPrice")),
                marca=p.get("brand"),
                ean=sku.get("ean"),
                url=link if link.startswith("http") else self.base + link,
                # miniatura 120x120 (a original tem 800-1000px)
                imagem=re.sub(r"/ids/(\d+)/", r"/ids/\1-120-120/", imgs[0]["imageUrl"]).split("?")[0] if imgs else None,
                unidade=unidade,
            )
