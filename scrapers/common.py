"""Infraestrutura comum dos scrapers: banco, normalização e cadência."""
from __future__ import annotations

import os
import re
import time
import unicodedata
from dataclasses import dataclass, field
from decimal import Decimal

import psycopg

DSN = os.environ.get("PRECOS_DSN", "postgresql://precos:precos@localhost:5433/precos_vr")

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36"
)

# Termos de busca: itens da cesta básica e de consumo frequente.
TERMOS_PADRAO = [
    "arroz", "feijão", "açúcar", "café", "óleo de soja", "azeite", "sal", "farinha de trigo",
    "macarrão", "molho de tomate", "leite", "leite condensado", "creme de leite", "manteiga",
    "margarina", "queijo mussarela", "presunto", "iogurte", "requeijão", "ovos",
    "frango", "carne moída", "linguiça", "salsicha", "pão de forma", "biscoito", "achocolatado",
    "farinha de mandioca", "fubá", "aveia", "sabão em pó", "detergente", "amaciante",
    "papel higiênico", "creme dental", "sabonete", "shampoo", "água sanitária", "desinfetante",
    "sabão líquido", "multiuso", "esponja", "saco de lixo",
    "refrigerante", "cerveja", "suco", "água mineral", "batata", "cebola", "tomate", "banana",
    "maionese", "ketchup", "atum", "sardinha", "milho verde", "extrato de tomate", "vinagre",
]


@dataclass
class Item:
    sku: str
    nome: str
    preco: Decimal
    preco_de: Decimal | None = None
    marca: str | None = None
    ean: str | None = None
    categoria: str | None = None
    url: str | None = None
    imagem: str | None = None
    disponivel: bool = True
    unidade: str | None = None
    extra: dict = field(default_factory=dict)


# ---------------------------------------------------------------- normalização
def sem_acento(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


_UNID = re.compile(
    r"(\d+(?:[.,]\d+)?)\s*(kg|kgs|quilo|g|gr|grs|grama|gramas|l|lt|lts|litro|litros|ml|un|und|unid|unidades)\b",
    re.I,
)
_MULTI = re.compile(r"\b(\d+)\s*[xX]\s*(\d+(?:[.,]\d+)?)\s*(kg|g|gr|l|lt|ml)\b", re.I)


def extrair_quantidade(nome: str) -> tuple[str | None, Decimal | None, str | None]:
    """Retorna (rótulo, quantidade_base, unidade_base) — base em g, ml ou un."""
    txt = sem_acento(nome.lower())
    m = _MULTI.search(txt)
    mult = Decimal(1)
    if m:
        mult = Decimal(m.group(1))
        num, uni = m.group(2), m.group(3)
    else:
        found = _UNID.findall(txt)
        if not found:
            return None, None, None
        num, uni = found[-1]
    q = Decimal(num.replace(",", "."))
    uni = uni.lower()
    if uni in ("kg", "kgs", "quilo"):
        base, ub, rot = q * 1000, "g", f"{q.normalize():f} kg"
    elif uni in ("g", "gr", "grs", "grama", "gramas"):
        base, ub, rot = q, "g", f"{q.normalize():f} g"
    elif uni in ("l", "lt", "lts", "litro", "litros"):
        base, ub, rot = q * 1000, "ml", f"{q.normalize():f} L"
    elif uni == "ml":
        base, ub, rot = q, "ml", f"{q.normalize():f} ml"
    else:
        base, ub, rot = q, "un", f"{q.normalize():f} un"
    if mult != 1:
        rot = f"{mult}x {rot}"
    return rot, base * mult, ub


_STOP = {"de", "da", "do", "das", "dos", "e", "com", "c", "tipo", "pct", "pacote", "emb", "embalagem",
         "pc", "un", "und", "unid", "cx", "caixa", "fd", "lata", "pet", "garrafa", "sache", "sachê"}


def ean_valido(ean: str | None) -> str | None:
    if not ean:
        return None
    e = re.sub(r"\D", "", str(ean))
    if len(e) not in (8, 12, 13, 14):
        return None
    if set(e) == {"0"} or e.startswith("2"):  # prefixo 2 = código interno/pesáveis
        return None
    digits = [int(d) for d in e.zfill(14)]
    s = sum(d * (3 if i % 2 == 0 else 1) for i, d in enumerate(digits[:-1]))
    if (10 - s % 10) % 10 != digits[-1]:
        return None
    return e if len(e) == 8 else e.lstrip("0").zfill(13)


def chave_produto(nome: str, ean: str | None, qtd_base, unidade_base) -> str:
    e = ean_valido(ean)
    if e:
        return f"ean:{e}"
    txt = sem_acento(nome.lower())
    txt = _MULTI.sub(" ", txt)
    txt = _UNID.sub(" ", txt)
    toks = [t for t in re.findall(r"[a-z0-9]+", txt) if t not in _STOP and len(t) > 1]
    q = f"{Decimal(qtd_base).normalize():f}{unidade_base}" if qtd_base else "?"
    return "nome:" + " ".join(sorted(set(toks))) + "|" + q


def dec(v) -> Decimal | None:
    if v is None or v == "":
        return None
    if isinstance(v, str):
        v = v.replace("R$", "").strip()
        if "," in v:
            v = v.replace(".", "").replace(",", ".")
    try:
        d = Decimal(str(v)).quantize(Decimal("0.01"))
    except Exception:
        return None
    return d if d > 0 else None


# ---------------------------------------------------------------- banco
class Gravador:
    """Abre uma coleta para um mercado e grava itens (upsert produto + linha de preço)."""

    def __init__(self, slug: str, nome: str, site: str, plataforma: str, loja_ref: str, cor: str):
        self.conn = psycopg.connect(DSN, autocommit=False)
        with self.conn.cursor() as cur:
            cur.execute(
                """INSERT INTO mercados (slug, nome, site, plataforma, loja_ref, cor)
                   VALUES (%s,%s,%s,%s,%s,%s)
                   ON CONFLICT (slug) DO UPDATE SET nome=EXCLUDED.nome, site=EXCLUDED.site,
                     plataforma=EXCLUDED.plataforma, loja_ref=EXCLUDED.loja_ref, cor=EXCLUDED.cor
                   RETURNING id""",
                (slug, nome, site, plataforma, loja_ref, cor),
            )
            self.mercado_id = cur.fetchone()[0]
            cur.execute("INSERT INTO coletas (mercado_id) VALUES (%s) RETURNING id", (self.mercado_id,))
            self.coleta_id = cur.fetchone()[0]
        self.conn.commit()
        self.vistos: set[str] = set()

    def gravar(self, it: Item, termo: str | None = None) -> bool:
        if it.sku in self.vistos or it.preco is None:
            return False
        self.vistos.add(it.sku)
        rot, qb, ub = extrair_quantidade(it.nome)
        unidade = it.unidade or rot
        ean = ean_valido(it.ean)
        chave = chave_produto(it.nome, ean, qb, ub)
        with self.conn.cursor() as cur:
            cur.execute(
                """INSERT INTO produtos (mercado_id, sku_externo, nome, marca, ean, categoria, unidade,
                                         qtd_base, unidade_base, chave, url, imagem, atualizado_em)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s, now())
                   ON CONFLICT (mercado_id, sku_externo) DO UPDATE SET
                     nome=EXCLUDED.nome, marca=EXCLUDED.marca, ean=EXCLUDED.ean,
                     categoria=COALESCE(EXCLUDED.categoria, produtos.categoria),
                     unidade=EXCLUDED.unidade, qtd_base=EXCLUDED.qtd_base, unidade_base=EXCLUDED.unidade_base,
                     chave=EXCLUDED.chave, url=EXCLUDED.url, imagem=EXCLUDED.imagem, atualizado_em=now()
                   RETURNING id""",
                (self.mercado_id, it.sku, it.nome.strip(), it.marca, ean, it.categoria or termo, unidade,
                 qb, ub, chave, it.url, it.imagem),
            )
            pid = cur.fetchone()[0]
            cur.execute(
                "INSERT INTO precos (produto_id, coleta_id, preco, preco_de, disponivel) VALUES (%s,%s,%s,%s,%s)",
                (pid, self.coleta_id, it.preco,
                 it.preco_de if it.preco_de and it.preco_de > it.preco else None, it.disponivel),
            )
        return True

    def fechar(self, erro: str | None = None):
        with self.conn.cursor() as cur:
            cur.execute(
                "UPDATE coletas SET fim=now(), status=%s, itens=%s, erro=%s WHERE id=%s",
                ("erro" if erro and not self.vistos else "ok", len(self.vistos), erro, self.coleta_id),
            )
        self.conn.commit()
        self.conn.close()


def pausa(seg: float = 0.6):
    time.sleep(seg)
