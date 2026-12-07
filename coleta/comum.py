"""Peças comuns da coleta: item, normalização de nomes/tamanhos e chave de comparação."""
from __future__ import annotations

import re
import time
import unicodedata
from dataclasses import dataclass
from decimal import Decimal

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/142.0 Safari/537.36"
)

# Termos de busca agrupados por seção (a seção aparece na UI como atalho).
TERMOS = {
    "Mercearia": ["arroz", "feijão", "açúcar", "café", "óleo de soja", "azeite", "sal", "farinha de trigo",
                  "macarrão", "molho de tomate", "extrato de tomate", "farinha de mandioca", "fubá", "aveia",
                  "biscoito", "achocolatado", "maionese", "ketchup", "atum", "sardinha", "milho verde", "vinagre",
                  "pão de forma", "pão francês", "flocão de milho", "café solúvel", "filtro de café",
                  "tempero", "caldo", "mistura para bolo", "fermento", "gelatina", "chocolate", "salgadinho"],
    "Laticínios": ["leite", "leite em pó", "leite condensado", "creme de leite", "manteiga", "margarina",
                   "queijo mussarela", "queijo prato", "presunto", "mortadela", "iogurte", "leite fermentado",
                   "requeijão", "ovos"],
    "Açougue": ["carne moída", "picanha", "alcatra", "contrafilé", "patinho", "acém", "costela", "fraldinha",
                "maminha", "frango", "peito de frango", "coxa de frango", "linguiça", "salsicha", "bisteca",
                "lombo suíno", "pernil", "bacon", "hambúrguer", "empanado de frango"],
    "Peixaria": ["tilápia", "salmão", "merluza", "camarão", "bacalhau", "peixe", "filé de peixe"],
    "Hortifruti": ["batata", "batata doce", "aipim", "cebola", "tomate", "alho", "cenoura", "abóbora", "chuchu",
                   "pimentão", "alface", "couve", "banana", "laranja", "maçã", "limão", "mamão", "abacaxi",
                   "melancia", "uva"],
    "Bebidas": ["refrigerante", "cerveja", "suco", "água mineral"],
    "Limpeza": ["sabão em pó", "sabão líquido", "detergente", "amaciante", "água sanitária", "desinfetante",
                "multiuso", "esponja", "papel higiênico", "papel toalha", "sabão em barra", "saco de lixo",
                "inseticida"],
    "Higiene": ["creme dental", "sabonete", "shampoo", "condicionador", "desodorante", "escova de dente",
                "fio dental", "absorvente", "cotonete", "protetor solar", "enxaguante bucal", "aparelho de barbear"],
    # Itens infantis: mercados e farmácias buscam
    "Baby": ["fralda", "lenço umedecido", "fórmula infantil", "leite infantil", "papinha", "cereal infantil",
             "mamadeira", "chupeta", "pomada para assadura", "shampoo infantil", "sabonete infantil",
             "creme dental infantil"],
    "Pet": ["ração cachorro", "ração gato"],
    # Só as farmácias buscam estes termos (supermercado online quase não vende remédio)
    "Farmácia": ["dipirona", "paracetamol", "ibuprofeno", "nimesulida", "dorflex", "neosaldina", "loratadina",
                 "omeprazol", "simeticona", "vitamina c", "soro fisiológico", "curativo", "álcool 70",
                 # genéricos mais vendidos no Brasil (IQVIA/PróGenéricos, 2025): pressão, diabetes, colesterol
                 "losartana", "hidroclorotiazida", "enalapril", "anlodipino", "atenolol", "sinvastatina",
                 "metformina", "tadalafila", "sildenafila"],
}

# Ração "sabor frango/carne" aparece na busca de açougue: vai para Pet pelo nome.
_PET = re.compile(r"\b(caes|cachorros?|gatos?|pet|racao|petiscos?|filhotes?|caninos?|felinos?|pedigree|whiskas|"
                  r"friskies|golden|premier|dog|cat)\b")


# Itens de bebê/criança que vieram de outras buscas ("shampoo", "sabonete", "leite em pó"...) vão para Baby.
_BABY = re.compile(r"\b(infantil|infantis|bebes?|baby|kids?|fraldas?|papinhas?|mamadeiras?|chupetas?|mucilon|"
                   r"aptamil|nestogeno|milnutri|enfamil|pampers|huggies|turma da monica|ninho fases|nan (?:supreme|comfor|sem))\b")
# ...mas não fralda geriátrica nem "cenoura baby", "baby beef" etc.
_NAO_BABY = re.compile(r"\b(geriatric[ao]s?|adultos?|bigfral|tena|plenitud|cenoura|milho|minimilho|tomate|batata|beef|"
                       r"espinafre|alface|rucula|couve|folhas?|agriao)\b")


def secao_do_produto(nome: str, secao: str) -> str:
    n = sem_acento(nome.lower())
    if _PET.search(n):
        return "Pet"
    if secao in ("Açougue", "Peixaria", "Hortifruti", "Bebidas"):
        return secao
    m = _BABY.search(n)
    # "kids" em comida (biscoito, iogurte) é só marketing; em higiene é item infantil
    if m and not _NAO_BABY.search(n) and not (m.group(1) in ("kid", "kids") and secao in ("Mercearia", "Laticínios")):
        return "Baby"
    if secao == "Baby":   # veio da busca de bebê mas não é (ex.: fralda geriátrica)
        return "Higiene"
    return secao


@dataclass
class Item:
    sku: str
    nome: str
    preco: Decimal
    preco_de: Decimal | None = None
    marca: str | None = None
    ean: str | None = None
    url: str | None = None
    imagem: str | None = None
    disponivel: bool = True
    unidade: str | None = None   # rótulo vindo da loja (ex.: "kg" para itens vendidos a peso)


def pausa(seg: float = 0.6):
    time.sleep(seg)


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
    if q <= 0:
        return None, None, None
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
    """Chave que agrupa o mesmo produto entre lojas: EAN ou nome normalizado + tamanho."""
    e = ean_valido(ean)
    if e:
        return f"ean:{e}"
    txt = sem_acento(nome.lower())
    txt = _MULTI.sub(" ", txt)
    txt = _UNID.sub(" ", txt)
    toks = [t for t in re.findall(r"[a-z0-9]+", txt) if t not in _STOP and len(t) > 1]
    q = f"{Decimal(qtd_base).normalize():f}{unidade_base}" if qtd_base else "?"
    return "nome:" + " ".join(sorted(set(toks))) + "|" + q
