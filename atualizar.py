"""Atualização completa: combustíveis (ANP) + supermercados. Pensado para rodar 1x por dia (madrugada).

    python atualizar.py               # tudo
    python atualizar.py --so-anp      # só combustíveis (rápido, ~10 s)

O log de cada execução fica em logs/atualizacao-AAAA-MM-DD.log.
"""
from __future__ import annotations

import argparse
import datetime as dt
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
SCRAPERS = RAIZ / "scrapers"
LOGS = RAIZ / "logs"


def rodar(args: list[str], log) -> int:
    log.write(f"\n=== {dt.datetime.now():%H:%M:%S} {' '.join(args)}\n")
    log.flush()
    p = subprocess.run([sys.executable, *args], cwd=SCRAPERS, stdout=log, stderr=subprocess.STDOUT,
                       env={**__import__("os").environ, "PYTHONIOENCODING": "utf-8"})
    log.write(f"=== código de saída {p.returncode}\n")
    return p.returncode


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--so-anp", action="store_true")
    a = ap.parse_args()
    LOGS.mkdir(exist_ok=True)
    with open(LOGS / f"atualizacao-{dt.date.today():%Y-%m-%d}.log", "a", encoding="utf-8") as log:
        # ANP publica 1x por semana; rodar todo dia é barato porque planilhas já importadas são puladas
        erros = rodar(["anp.py", "--semanas", "2"], log)
        if not a.so_anp:
            erros += rodar(["run.py"], log)
        log.write(f"\n=== fim {dt.datetime.now():%H:%M:%S}\n")
    return 1 if erros else 0


if __name__ == "__main__":
    sys.exit(main())
