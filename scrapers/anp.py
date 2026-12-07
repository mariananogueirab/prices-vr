"""Importa os preços de combustíveis por posto do Levantamento de Preços da ANP (planilhas semanais).

Uso:
    python anp.py                 # últimas 2 semanas publicadas
    python anp.py --semanas 26    # carga histórica (~6 meses)
    python anp.py --municipio "BARRA MANSA"
"""
from __future__ import annotations

import argparse
import re
import tempfile
from datetime import datetime
from pathlib import Path

import openpyxl
import psycopg
import requests

from common import DSN, USER_AGENT, pausa

PAGINA = ("https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/precos/"
          "levantamento-de-precos-de-combustiveis-ultimas-semanas-pesquisadas")
COLS = ["CNPJ", "RAZÃO", "FANTASIA", "ENDEREÇO", "NÚMERO", "COMPLEMENTO", "BAIRRO", "CEP",
        "MUNICÍPIO", "ESTADO", "BANDEIRA", "PRODUTO", "UNIDADE DE MEDIDA", "PREÇO DE REVENDA", "DATA DA COLETA"]


def listar_planilhas(s: requests.Session) -> list[str]:
    html = s.get(PAGINA, timeout=60).text
    links = re.findall(r'href="([^"]+/revendas_lpc_[^"]+\.xlsx)"', html)
    return list(dict.fromkeys(links))  # mantém a ordem da página (mais recente primeiro)


def _txt(v) -> str | None:
    if v is None:
        return None
    s = str(v).strip()
    return re.sub(r"\s+", " ", s) or None


def ler_planilha(caminho: Path, municipio: str):
    wb = openpyxl.load_workbook(caminho, read_only=True)
    try:
        yield from _linhas(wb.active, municipio)
    finally:
        wb.close()  # no Windows o arquivo fica travado enquanto o workbook estiver aberto


def _linhas(ws, municipio: str):
    periodo, idx = None, None
    for r in ws.iter_rows(values_only=True):
        if idx is None:
            c0 = str(r[0] or "")
            if c0.upper().startswith("PERÍODO"):
                d = re.findall(r"\d{2}/\d{2}/\d{4}", c0)
                periodo = [datetime.strptime(x, "%d/%m/%Y").date() for x in d]
            if c0.strip().upper() == "CNPJ":
                hdr = [str(c or "").strip().upper() for c in r]
                idx = {c: hdr.index(c) for c in COLS}
            continue
        if not r or str(r[idx["MUNICÍPIO"]] or "").strip().upper() != municipio:
            continue
        yield periodo, {c: r[i] for c, i in idx.items()}


def importar(semanas: int, municipio: str, forcar: bool = False):
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    links = listar_planilhas(s)[:semanas]
    print(f"{len(links)} planilha(s) a processar")
    with psycopg.connect(DSN) as conn, tempfile.TemporaryDirectory() as tmp:
        for url in links:
            nome = url.rsplit("/", 1)[-1]
            ja = conn.execute("SELECT count(*) FROM combustivel_precos WHERE arquivo=%s", (nome,)).fetchone()[0]
            if ja and not forcar:
                print(f"  {nome}: já importada ({ja} preços)")
                continue
            dest = Path(tmp) / nome
            r = s.get(url, timeout=120)
            r.raise_for_status()
            dest.write_bytes(r.content)
            n = 0
            for periodo, row in ler_planilha(dest, municipio):
                cnpj = re.sub(r"\D", "", str(row["CNPJ"])).zfill(14)
                endereco = ", ".join(x for x in (_txt(row["ENDEREÇO"]), _txt(row["NÚMERO"]), _txt(row["COMPLEMENTO"])) if x)
                data = row["DATA DA COLETA"]
                data = data.date() if isinstance(data, datetime) else datetime.strptime(str(data), "%d/%m/%Y").date()
                # cadastro (nome, bandeira, endereço) só é sobrescrito por uma coleta mais recente
                conn.execute(
                    """INSERT INTO postos (cnpj, razao, fantasia, bandeira, endereco, bairro, cep, municipio, uf, info_data, atualizado_em)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s, now())
                       ON CONFLICT (cnpj) DO UPDATE SET razao=EXCLUDED.razao, fantasia=EXCLUDED.fantasia,
                         bandeira=EXCLUDED.bandeira, endereco=EXCLUDED.endereco, bairro=EXCLUDED.bairro,
                         cep=EXCLUDED.cep, info_data=EXCLUDED.info_data, atualizado_em=now()
                       WHERE postos.info_data IS NULL OR postos.info_data <= EXCLUDED.info_data""",
                    (cnpj, _txt(row["RAZÃO"]), _txt(row["FANTASIA"]), _txt(row["BANDEIRA"]), endereco,
                     _txt(row["BAIRRO"]), str(row["CEP"] or "").zfill(8), _txt(row["MUNICÍPIO"]), _txt(row["ESTADO"]), data))
                conn.execute(
                    """INSERT INTO combustivel_precos (cnpj, produto, unidade, preco, data_coleta, semana_inicio, semana_fim, arquivo)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (cnpj, produto, data_coleta) DO UPDATE SET preco=EXCLUDED.preco, arquivo=EXCLUDED.arquivo""",
                    (cnpj, _txt(row["PRODUTO"]), _txt(row["UNIDADE DE MEDIDA"]), row["PREÇO DE REVENDA"],
                     data, periodo[0], periodo[1], nome))
                n += 1
            conn.commit()
            print(f"  {nome}: {n} preços de {municipio.title()}")
            pausa(1.0)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--semanas", type=int, default=2)
    ap.add_argument("--municipio", default="VOLTA REDONDA")
    ap.add_argument("--forcar", action="store_true", help="reimporta planilhas já carregadas")
    a = ap.parse_args()
    importar(a.semanas, a.municipio.upper(), a.forcar)
