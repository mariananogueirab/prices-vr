"""Combustíveis: preços por posto do Levantamento de Preços da ANP (planilhas semanais), só Volta Redonda."""
from __future__ import annotations

import re
import tempfile
from datetime import datetime
from pathlib import Path

import openpyxl
import requests

from comum import USER_AGENT, pausa

PAGINA = ("https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/precos/"
          "levantamento-de-precos-de-combustiveis-ultimas-semanas-pesquisadas")
COLS = ["CNPJ", "RAZÃO", "FANTASIA", "ENDEREÇO", "NÚMERO", "BAIRRO", "BANDEIRA", "PRODUTO",
        "UNIDADE DE MEDIDA", "PREÇO DE REVENDA", "DATA DA COLETA", "MUNICÍPIO"]
ORDEM = ["GASOLINA COMUM", "GASOLINA ADITIVADA", "ETANOL", "DIESEL S10", "DIESEL", "GNV", "GLP"]


def _txt(v) -> str | None:
    if v is None:
        return None
    s = re.sub(r"\s+", " ", str(v).strip())
    return s or None


def _linhas(caminho: Path, municipio: str):
    wb = openpyxl.load_workbook(caminho, read_only=True)
    try:
        periodo, idx = None, None
        for r in wb.active.iter_rows(values_only=True):
            if idx is None:
                c0 = str(r[0] or "")
                if c0.upper().startswith("PERÍODO"):
                    periodo = [datetime.strptime(x, "%d/%m/%Y").date() for x in re.findall(r"\d{2}/\d{2}/\d{4}", c0)]
                if c0.strip().upper() == "CNPJ":
                    hdr = [str(c or "").strip().upper() for c in r]
                    idx = {c: hdr.index(c) for c in COLS}
                continue
            if r and str(r[idx["MUNICÍPIO"]] or "").strip().upper() == municipio:
                yield periodo, {c: r[i] for c, i in idx.items()}
    finally:
        wb.close()


def coletar(semanas: int = 10, municipio: str = "VOLTA REDONDA") -> dict:
    s = requests.Session()
    # sem Accept de navegador o gov.br responde 404 em JSON
    s.headers.update({"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,*/*",
                      "Accept-Language": "pt-BR,pt;q=0.9"})
    html = s.get(PAGINA, timeout=60).text
    links = list(dict.fromkeys(re.findall(r'href="([^"]+/revendas_lpc_[^"]+\.xlsx)"', html)))[:semanas]
    if not links:
        raise RuntimeError("nenhuma planilha encontrada na página da ANP")
    registros = []
    with tempfile.TemporaryDirectory() as tmp:
        for url in links:
            dest = Path(tmp) / url.rsplit("/", 1)[-1]
            r = s.get(url, timeout=120)
            r.raise_for_status()
            dest.write_bytes(r.content)
            for periodo, row in _linhas(dest, municipio):
                data = row["DATA DA COLETA"]
                data = data.date() if isinstance(data, datetime) else datetime.strptime(str(data), "%d/%m/%Y").date()
                registros.append(dict(
                    cnpj=re.sub(r"\D", "", str(row["CNPJ"])).zfill(14),
                    posto=_txt(row["FANTASIA"]) or _txt(row["RAZÃO"]),
                    endereco=", ".join(x for x in (_txt(row["ENDEREÇO"]), _txt(row["NÚMERO"])) if x),
                    bairro=_txt(row["BAIRRO"]), bandeira=_txt(row["BANDEIRA"]),
                    produto=_txt(row["PRODUTO"]), unidade=_txt(row["UNIDADE DE MEDIDA"]),
                    preco=float(row["PREÇO DE REVENDA"]), data=data, semana=periodo[0], semana_fim=periodo[1]))
            print(f"  ANP {dest.name}: ok", flush=True)
            pausa(1.0)
    return _resumir(registros)


def _resumir(regs: list[dict]) -> dict:
    if not regs:
        return {"semana": None, "produtos": []}
    ultima = max(r["semana"] for r in regs)
    produtos = sorted({r["produto"] for r in regs}, key=lambda p: ORDEM.index(p) if p in ORDEM else 99)
    saida = []
    for prod in produtos:
        rp = [r for r in regs if r["produto"] == prod]
        # semana a semana: menor / média / maior
        semanas = {}
        for r in rp:
            semanas.setdefault(r["semana"], []).append(r["preco"])
        hist = [{"semana": k.isoformat(), "menor": min(v), "media": round(sum(v) / len(v), 3), "maior": max(v)}
                for k, v in sorted(semanas.items())]
        # preço mais recente de cada posto (últimas 3 semanas)
        atual = {}
        for r in sorted(rp, key=lambda r: r["data"]):
            atual[r["cnpj"]] = r
        recentes = [r for r in atual.values() if (ultima - r["semana"]).days <= 21]
        postos = sorted(({"posto": r["posto"], "bairro": r["bairro"], "endereco": r["endereco"],
                          "bandeira": r["bandeira"], "preco": r["preco"], "data": r["data"].isoformat()}
                         for r in recentes), key=lambda r: r["preco"])
        saida.append({"produto": prod, "unidade": rp[0]["unidade"], "historico": hist, "postos": postos})
    fim = max(r["semana_fim"] for r in regs if r["semana"] == ultima)
    return {"semana": {"inicio": ultima.isoformat(), "fim": fim.isoformat()}, "produtos": saida}
