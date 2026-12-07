"""Lojas VipCommerce (Bramil, Royal, Spani).

Abre o site num navegador headless como um visitante comum, seleciona a loja de
Volta Redonda (preferência `cdSelecionado` que o próprio site grava no localStorage)
e lê as respostas JSON que a página de busca recebe. Não manipula tokens.
"""
from __future__ import annotations

import os
import re
from urllib.parse import quote

from playwright.sync_api import sync_playwright

from comum import Item, dec, pausa

IMG = "https://produto-assets-vipcommerce-com-br.br-se1.magaluobjects.com/250x250/{}"

LOJAS = {
    "bramil": dict(nome="Bramil", site="https://www.bramilemcasa.com.br/", cd="24", cor="#2e6fbd",
                   loja_ref="Volta Redonda"),
    "royal": dict(nome="Royal", site="https://www.royalsupermercados.com.br/", cd="1", cor="#7a4fb3",
                  loja_ref="Volta Redonda – Retiro"),
    "spani": dict(nome="Spani", site="https://www.spanionline.com.br/", cd="6", cor="#d1495b",
                  loja_ref="Volta Redonda"),
}


def _abrir_navegador(pw):
    """Usa o Edge instalado se existir (Windows); senão o Chromium do Playwright (servidor/GitHub Actions)."""
    canal = os.environ.get("PW_CHANNEL")
    if canal is None:
        try:
            return pw.chromium.launch(channel="msedge", headless=True)
        except Exception:
            return pw.chromium.launch(headless=True)
    return pw.chromium.launch(channel=canal or None, headless=True)


class VipCommerce:
    def __init__(self, slug: str, max_paginas: int = 24):
        self.cfg = LOJAS[slug]
        self.loja_ref = self.cfg["loja_ref"]
        self.site = self.cfg["site"]
        self.max_paginas = max_paginas   # 20 itens por página
        self._pw = sync_playwright().start()
        self._b = _abrir_navegador(self._pw)
        self.pg = self._b.new_page(locale="pt-BR")
        self._capturas: list[dict] = []
        self.endereco = None
        self.pg.on("response", self._on_resp)
        self.pg.goto(self.site, wait_until="networkidle", timeout=90000)
        self.pg.evaluate(f"localStorage.setItem('cdSelecionado', '{self.cfg['cd']}')")

    def _on_resp(self, r):
        if "centros_distribuicoes/retiradas" in r.url and r.status == 200 and not self.endereco:
            try:   # lista de lojas que o site carrega: pega o endereço da loja de VR
                for cd in (r.json().get("data") or []):
                    if str(cd.get("id")) == self.cfg["cd"] and isinstance(cd.get("endereco"), dict):
                        e = cd["endereco"]
                        self.endereco = ", ".join(x for x in (e.get("logradouro"), e.get("numero"), e.get("bairro")) if x)
            except Exception:
                pass
        if "/buscas/produtos/termo/" in r.url and r.status == 200:
            m = re.search(r"centro_distribuicao/(\d+)/", r.url)
            if m and m.group(1) == self.cfg["cd"]:
                try:
                    self._capturas.append(r.json())
                except Exception:
                    pass

    def fechar(self):
        self._b.close()
        self._pw.stop()

    def _resposta(self, pag: int) -> dict | None:
        for c in reversed(self._capturas):
            if (c.get("paginator") or {}).get("page", 1) == pag:
                return c
        return None

    def _abrir(self, caminho: str, pag: int) -> dict | None:
        """Navega pelo roteador do próprio app (sem recarregar a página); recarrega se não vier resposta."""
        self._capturas.clear()
        self.pg.evaluate("p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate', {state: {}})); }",
                         caminho)
        for _ in range(60):
            if (r := self._resposta(pag)):
                return r
            self.pg.wait_for_timeout(200)
        self._capturas.clear()
        self.pg.goto(self.site.rstrip("/") + caminho, wait_until="networkidle", timeout=90000)
        self.pg.wait_for_timeout(800)
        return self._resposta(pag)

    def buscar(self, termo: str):
        for pag in range(1, self.max_paginas + 1):
            dados = self._abrir(f"/busca?termo={quote(termo)}" + (f"&page={pag}" if pag > 1 else ""), pag)
            if not dados:
                break
            for p in (dados.get("data") or {}).get("produtos", []):
                it = self._item(p)
                if it:
                    yield it
            pagin = dados.get("paginator") or {}
            if pagin.get("page", pag) >= pagin.get("total_pages", 1):
                break
            pausa(0.5)

    def _item(self, p: dict) -> Item | None:
        preco = dec(p.get("preco"))
        if not preco or not p.get("disponivel", True):
            return None
        preco_de = None
        of = p.get("oferta") or {}
        # oferta exibida a qualquer visitante (ignora as marcadas como exclusivas/clube)
        exclusiva = bool(of.get("oferta_exclusiva")) or "clube" in str(of.get("nome", "")).lower()
        if p.get("em_oferta") and of.get("preco_oferta") and not exclusiva:
            preco_de = dec(of.get("preco_antigo")) or preco
            preco = dec(of["preco_oferta"])
        return Item(
            sku=str(p.get("produto_id") or p.get("sku")),
            nome=p.get("descricao", "").strip(),
            preco=preco,
            preco_de=preco_de,
            ean=p.get("codigo_barras"),
            url=f"{self.site}produtos/detalhe/{p.get('produto_id')}/{p.get('link', '')}",
            imagem=IMG.format(p["imagem"]) if p.get("imagem") else None,
            unidade="kg" if (p.get("unidade_sigla") or "").upper() == "KG" else None,
        )
