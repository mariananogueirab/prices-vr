# Preços VR — supermercados e combustíveis em Volta Redonda

Duas áreas na mesma UI:

- **Supermercados** — coleta preços dos sites de supermercados com loja em Volta Redonda (busca, cesta, painel).
- **Combustíveis** — preços por posto do Levantamento de Preços da ANP (ranking, evolução semanal, etanol × gasolina).

## Fontes

| Mercado | Site | Plataforma | Loja usada |
|---|---|---|---|
| Atacadão | atacadao.com.br | VTEX (API pública de busca) | região do CEP 27260-000 |
| Bramil | bramilemcasa.com.br | VipCommerce | loja VR (cd 24) |
| Royal Supermercados | royalsupermercados.com.br | VipCommerce | loja VR – Retiro (cd 1) |
| Spani Atacadista | spanionline.com.br | VipCommerce | loja VR (cd 6) |

Fora (por enquanto): Rede Supermarket (lojas de VR só vendem via iFood, que bloqueia robôs),
Assaí (só encarte em imagem), Carrefour (bloqueio Cloudflare), Prezunic/Guanabara/Mundial (sem loja em VR).

Os sites VipCommerce são lidos abrindo a página de busca num navegador headless (Edge
instalado) com a loja de VR selecionada, e capturando o JSON que a própria página recebe.

## Combustíveis (ANP)

A ANP publica toda semana uma planilha com o preço de cada posto pesquisado
([página oficial](https://www.gov.br/anp/pt-br/assuntos/precos-e-defesa-da-concorrencia/precos/levantamento-de-precos-de-combustiveis-ultimas-semanas-pesquisadas)).
`scrapers/anp.py` baixa as planilhas, filtra Volta Redonda e grava em `postos` / `combustivel_precos`.
É uma **amostra** (~20 postos em VR, coleta semanal) — nem todos os postos aparecem.

```bash
python scrapers/anp.py                 # últimas 2 semanas (planilhas já importadas são puladas)
python scrapers/anp.py --semanas 26    # carga histórica
```

## Atualização dos dados

Os dados **não** são buscados quando a página abre nem a cada busca: a UI só lê o banco.
A coleta roda por fora, com um comando:

```bash
python atualizar.py            # ANP + supermercados (~15 min); log em logs/
python atualizar.py --so-anp   # só combustíveis (~10 s)
```

Recomendado: 1x por dia de madrugada (Agendador de Tarefas do Windows ou cron).

## Como rodar

```bash
docker compose up -d                  # Postgres 17 em localhost:5433 (precos/precos, banco precos_vr)
pip install -r requirements.txt
cd scrapers && python run.py          # coleta todos os mercados com a lista de termos padrão
cd .. && python -m uvicorn api.main:app --port 8010   # UI em http://localhost:8010
```

Opções da coleta: `python run.py --mercados atacadao,spani --termos "arroz,café" --paginas 2`.
Cada execução grava uma nova linha de preço por produto, formando o histórico.

## Como a comparação funciona

- Produtos de mercados diferentes são agrupados pelo **EAN** (código de barras). Sem EAN válido,
  usa nome normalizado + tamanho da embalagem.
- O tamanho é extraído do nome (5kg, 1L, 12x350ml…) para calcular **preço por kg/L**.
- Preço de oferta aberta a qualquer visitante é usado como preço; o preço cheio fica em `preco_de`.

## Estrutura

- `db/schema.sql` — tabelas `mercados`, `coletas`, `produtos`, `precos` e a view `v_preco_atual`
- `scrapers/` — `atacadao.py`, `vipcommerce.py`, `common.py` (normalização + gravação), `run.py`
- `api/main.py` — FastAPI: `/api/busca`, `/api/produto`, `/api/cesta`, `/api/painel`, `/api/mercados`
- `web/` — UI (HTML/CSS/JS puro + Chart.js)
